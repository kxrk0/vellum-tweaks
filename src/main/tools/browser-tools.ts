import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { assertAgentViewable } from '../core/agent-view-guard';
import { isUniformBitmap, blankCaptureNote, blankBrowserNote } from './blank-capture';
import type { RailBrowserAction } from '@shared/types';
import type { NativeImage } from 'electron';

/**
 * The width a capture is downscaled to before the model sees it, so a
 * screenshot costs a bounded number of image tokens.
 */
const MODEL_IMAGE_WIDTH = 1200;
/**
 * Resample only when it actually buys something. A 1264px capture was being
 * resampled to 1200 — a 5% cut that saves no meaningful tokens and softens
 * exactly the thing a design loop is looking at: small text. Measured on
 * 2026-09-13, the model could describe a page's layout from such a capture
 * but declined to read a 13-digit number off it, correctly, because the
 * digits had been smeared by a resample that gained nothing.
 */
const RESIZE_ABOVE = Math.round(MODEL_IMAGE_WIDTH * 1.25);

/**
 * How long to keep re-capturing while the frame is still one flat colour.
 * Paid only when nothing has rendered — the first capture of a page that
 * painted breaks the loop before any of these elapse.
 */
const SETTLE_PAUSES_MS = [250, 500, 1000];

/** The copy the model receives: full size unless it is genuinely oversized. */
function forModel(image: NativeImage): { base64: string; width: number; height: number } {
  const { width, height } = image.getSize();
  const sized = width > RESIZE_ABOVE ? image.resize({ width: MODEL_IMAGE_WIDTH }) : image;
  return { base64: sized.toJPEG(82).toString('base64'), width, height };
}
import type { Tool } from './types';

/**
 * The workspace's `.vellum/env.yaml allowedHosts` — user-committed config, so
 * it may open the gate on hosts the guard would otherwise refuse. Empty when
 * no workspace is bound or the manifest is absent; the loader is fail-soft.
 */
async function allowedHosts(ctx: { workspace: { getRoot(): string | null } }): Promise<string[]> {
  const root = ctx.workspace.getRoot();
  if (!root) return [];
  try {
    const { loadEnvManifest } = await import('../env-manifest/loader');
    return (await loadEnvManifest(root)).allowedHosts;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* take_screenshot                                                      */
/* ------------------------------------------------------------------ */

export const takeScreenshotTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'take_screenshot',
    description:
      'Navigate to a URL in a hidden browser window, capture the rendered page as a PNG screenshot, and SEE it. Works on https:// pages, on a file:// path inside the workspace, and on a localhost dev server you started with execute_command.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to capture, with protocol: https://, http://localhost:PORT, or file:// inside the workspace.' },
        fullPage: {
          type: 'boolean',
          description: 'Whether to capture the full scrollable page. Default false (viewport only).'
        },
        viewportWidth: { type: 'number', description: 'Viewport width in pixels. Default 1280.' },
        viewportHeight: { type: 'number', description: 'Viewport height in pixels. Default 800.' }
      },
      required: ['url']
    }
  },
  async execute(input, ctx) {
    const url = String(input['url']).trim();
    try {
      await assertAgentViewable(url, ctx, await allowedHosts(ctx));
    } catch (err) {
      // A refusal the model can act on. Returned rather than thrown so the
      // reason reaches the transcript instead of a bare "failed" row — and
      // MARKED as one, or the guard doing its job is counted against the tool
      // that obeyed it.
      return {
        content: `Cannot screenshot ${url}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
        errorKind: 'refusal',
      };
    }
    const viewportWidth = Math.max(100, Number(input['viewportWidth'] ?? 1280));
    const viewportHeight = Math.max(100, Number(input['viewportHeight'] ?? 800));

    const screenshotDir = path.join(app.getPath('userData'), 'screenshots');
    await fs.mkdir(screenshotDir, { recursive: true });

    const timestamp = Date.now();
    const outPath = path.join(screenshotDir, `screenshot-${timestamp}.png`);

    const win = new BrowserWindow({
      width: viewportWidth,
      height: viewportHeight,
      show: false,
      webPreferences: {
        // Disable Node integration in the capture window — it's a
        // read-only renderer for remote URLs.
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: 'agent-browser',
        // webSecurity stays ON — this window loads an agent-chosen remote URL.
        webSecurity: true
      }
    });

    try {
      // The HTTP status, which `did-fail-load` does not carry: that event is
      // for network-level failures, so a 404 or a 500 finishes loading like
      // any other page and used to be captured and described as the site.
      let httpStatus = 0;
      win.webContents.once('did-navigate', (_e, _u, code) => {
        httpStatus = code;
      });

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(`Page load timed out after 30 s: ${url}`));
        }, 30_000);

        win.webContents.once('did-finish-load', () => {
          clearTimeout(timeout);
          resolve();
        });

        win.webContents.once('did-fail-load', (_event, errCode, errDesc) => {
          clearTimeout(timeout);
          reject(new Error(`Failed to load ${url}: ${errDesc} (code ${errCode})`));
        });

        win.loadURL(url).catch(reject);
      });

      // The URL was checked; the page that answered is a different fact.
      // `loadURL` lets Chromium chase redirects wherever they lead, so a
      // public host that 302s to the cloud-metadata endpoint or to an
      // intranet box was captured, attached, and described as the URL that
      // was asked for. Checked before the capture, so nothing is rendered
      // into an image the model then reads.
      const landedOn = win.webContents.getURL();
      if (landedOn && landedOn !== url) {
        try {
          await assertAgentViewable(landedOn, ctx, await allowedHosts(ctx));
        } catch (err) {
          return {
            content:
              `${url} redirected to ${landedOn}, which this session may not open: ` +
              `${err instanceof Error ? err.message : String(err)}\n\n` +
              `Nothing was captured. Screenshot the final URL directly if it is one you meant.`,
            isError: true,
            errorKind: 'refusal',
          };
        }
      }

      /**
       * `did-finish-load` means the bundle ARRIVED, not that it ran. Every dev
       * server the design loop points at mounts its UI in JavaScript after
       * that, so the frame at this instant is the empty shell.
       *
       * Retry only while the frame is flat: a page that rendered pays nothing,
       * and a page that never renders costs a bounded wait and then says so.
       */
      let image = await win.webContents.capturePage();
      let waited = 0;
      for (const pause of SETTLE_PAUSES_MS) {
        const { width: w, height: h } = image.getSize();
        if (!isUniformBitmap(image.toBitmap(), w, h)) break;
        await new Promise((r) => setTimeout(r, pause));
        waited += pause;
        image = await win.webContents.capturePage();
      }
      const size = image.getSize();
      const stillBlank = isUniformBitmap(image.toBitmap(), size.width, size.height);

      const png = image.toPNG();
      await fs.writeFile(outPath, png);

      // Seeing-agent channel: hand the capture to the MODEL too, JPEG-
      // compressed and downscaled only when it is genuinely oversized, so a
      // screenshot costs a bounded number of image tokens without smearing
      // the text on a capture that was already close to the budget.
      const { base64: jpegBase64, width, height } = forModel(image);
      // A status the page itself may not show plainly. Said once, next to the
      // picture, so an error page cannot be mistaken for the site.
      const statusLine =
        httpStatus >= 400 ? `\nThe server answered HTTP ${httpStatus} for this URL.` : '';

      return {
        content:
          `Captured screenshot of ${url} (${width}x${height}px).
Saved to: ${outPath}
File size: ${png.length} bytes.
The screenshot is attached — inspect it before claiming the page looks right.` +
          statusLine +
          (stillBlank ? blankCaptureNote(url, waited) : ''),
        images: [{ mediaType: 'image/jpeg', base64: jpegBase64 }],
        display: {
          kind: 'image',
          mediaType: 'image/jpeg',
          base64: jpegBase64,
          caption: `${url} · ${width}×${height}`,
          // The card previews the JPEG and opens the PNG: a 1200px re-encode
          // is the model's budget, not the reader's.
          path: outPath
        }
      };
    } catch (err) {
      return {
        content: `Screenshot failed for ${url}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    } finally {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  }
};

/* ------------------------------------------------------------------ */
/* browser — the tab the user is looking at                            */
/* ------------------------------------------------------------------ */

/**
 * One tool for the whole browser, replacing `browser_navigate` and
 * `browser_screenshot`.
 *
 * Two reasons, and the first is a defect. Those tools drove a HIDDEN
 * offscreen window in its own partition, so the model would report "the site
 * is open in the harness browser" while the Browser tab on screen still
 * showed whatever the user had typed — both true, about different windows.
 * Every action here runs on the rail's own guest, so what the model does is
 * what the reader sees.
 *
 * The second is reach. The click and type tools were deleted in the
 * 118→16 cut as exports nobody imported, which left the design loop able to
 * look at a page and unable to touch it — design mode's own protocol says
 * "a state you cannot reach by navigation, you describe rather than claim to
 * have seen". Folding every action into one tool buys back click, type,
 * press, scroll, read, wait and history for ONE registry slot, and the
 * registry shrinks from 18 tools to 17.
 */
/** The actions that carry something off the page — text, a value, an image.
 *  `state`, the navigations and the input actions report only where the guest
 *  is, which is how the model notices it moved. */
const CONTENT_ACTIONS = new Set<string>(['read', 'eval', 'screenshot']);

export const browserTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser',
    description:
      "Drive the app's Browser tab — the page the user can see. Navigate, then click, type, read or screenshot it. Use this to reach a state you cannot reach by URL (open a menu, fill a form, log in) and to check your own work. take_screenshot is the one-shot alternative when you only need a picture of a URL.",
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'navigate',
            'click',
            'type',
            'press',
            'scroll',
            'read',
            'screenshot',
            'eval',
            'wait_for',
            'back',
            'forward',
            'reload',
            'state',
          ],
          description: 'What to do. Start with navigate.',
        },
        url: { type: 'string', description: 'navigate: https://, http://localhost:PORT, or a file:// path inside the workspace.' },
        selector: { type: 'string', description: 'CSS selector for click / type / wait_for, and for read to scope it.' },
        text: { type: 'string', description: 'type: the text to enter. press: the key name (default Enter).' },
        html: { type: 'boolean', description: 'read: return markup instead of visible text.' },
        y: { type: 'number', description: 'scroll: absolute Y in pixels.' },
        expression: {
          type: 'string',
          description:
            'eval: ONE JavaScript expression evaluated in the page. For several statements wrap them: (() => { …; return x })().',
        },
        timeout_ms: { type: 'number', description: 'How long to wait. Default 30000 for navigate, 10000 for wait_for.' },
      },
      required: ['action'],
    },
  },
  async execute(input, ctx) {
    const action = String(input['action'] ?? 'state') as RailBrowserAction;
    const bridge = ctx.railBrowser;
    if (!bridge || !bridge.available()) {
      return {
        content:
          'The browser is part of the desktop app and there is no window here. Use take_screenshot for a one-shot capture, or execute_command with curl to read a URL.',
        isError: true,
        errorKind: 'refusal',
      };
    }

    const url = typeof input['url'] === 'string' ? input['url'].trim() : undefined;
    if (action === 'navigate') {
      if (!url) return { content: 'browser: navigate needs a url.', isError: true };
      try {
        await assertAgentViewable(url, ctx, await allowedHosts(ctx));
      } catch (err) {
        return {
          content: `Cannot open ${url}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
          errorKind: 'refusal',
        };
      }
    }

    const res = await bridge.run({
      action,
      url,
      selector: typeof input['selector'] === 'string' ? input['selector'] : undefined,
      text: typeof input['text'] === 'string' ? input['text'] : undefined,
      html: input['html'] === true,
      y: typeof input['y'] === 'number' ? input['y'] : undefined,
      expression: typeof input['expression'] === 'string' ? input['expression'] : undefined,
      timeoutMs:
        typeof input['timeout_ms'] === 'number'
          ? input['timeout_ms']
          : action === 'wait_for'
            ? 10_000
            : undefined,
    });

    if (!res.ok) {
      return { content: `browser ${action} failed: ${res.error ?? 'unknown error'}`, isError: true };
    }

    // The agent may read only what it may open.
    //
    // Checking `navigate` alone was one hop short: `eval` runs arbitrary
    // JavaScript in the guest, and `location.href = …` from inside the page is
    // not a navigate action. Three calls — navigate to the workspace's own
    // index.html, eval a redirect to the cloud-metadata endpoint, read —
    // walked the guard and handed the model the credentials document. A page
    // that chases a redirect on its own does the same thing with no eval at
    // all. So the rule is stated again where the content is handed over,
    // against the page the guest actually ended up on.
    if (CONTENT_ACTIONS.has(action) && res.url) {
      try {
        await assertAgentViewable(res.url, ctx, await allowedHosts(ctx));
      } catch (err) {
        return {
          content:
            `Refusing to return what is on ${res.url}: ` +
            `${err instanceof Error ? err.message : String(err)}\n\n` +
            `The page moved somewhere this session may not open. Navigate to an allowed URL first.`,
          isError: true,
          errorKind: 'refusal',
        };
      }
    }

    if (action === 'screenshot' && res.base64) {
      // The renderer hands back the capture at FULL resolution. Main keeps the
      // PNG and makes the model's copy from it: the ≤1200px JPEG is a token
      // budget, and it should not also be the only thing the reader can open.
      const { nativeImage } = await import('electron');
      const full = nativeImage.createFromBuffer(Buffer.from(res.base64, 'base64'));
      const dir = path.join(app.getPath('userData'), 'screenshots');
      await fs.mkdir(dir, { recursive: true });
      const outPath = path.join(dir, `browser-${Date.now()}.png`);
      await fs.writeFile(outPath, full.toPNG());

      const { base64: jpegBase64, width, height } = forModel(full);
      const caption = `${res.url ?? 'page'} · ${width}×${height}`;
      // `blank-capture.ts` was written because a flat frame came back as a
      // success with "inspect it before claiming the page looks right", and
      // design mode's protocol then asked the model to judge it. That is this
      // tool too — the one capturing the tab the agent has been driving — and
      // it had no check at all.
      const blank = isUniformBitmap(full.toBitmap(), width, height);
      return {
        content:
          `Captured the browser tab (${width}x${height}px) showing ${res.url}.
Saved to: ${outPath}
The screenshot is attached — inspect it before claiming the page looks right.` +
          (blank ? blankBrowserNote(res.url ?? 'the page') : ''),
        images: [{ mediaType: 'image/jpeg', base64: jpegBase64 }],
        display: {
          kind: 'image',
          mediaType: 'image/jpeg',
          base64: jpegBase64,
          caption,
          path: outPath,
        },
      };
    }

    if (action === 'read' || action === 'eval') {
      const body = res.text ?? '';
      return {
        content: body
          ? `${res.url ?? ''}

${body}`
          : `${action} returned nothing from ${res.url ?? 'the page'}.`,
      };
    }

    const where = res.title ? `"${res.title}" (${res.url})` : (res.url ?? 'the page');
    return { content: `browser ${action}: now on ${where}.` };
  },
};
