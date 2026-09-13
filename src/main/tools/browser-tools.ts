import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { assertAgentViewable } from '../core/agent-view-guard';
import type { Tool } from './types';
import type { AgentBrowser } from '../browser/agent-browser';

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
      // reason reaches the transcript instead of a bare "failed" row.
      return {
        content: `Cannot screenshot ${url}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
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

      const image = await win.webContents.capturePage();
      const png = image.toPNG();
      await fs.writeFile(outPath, png);

      const { width, height } = image.getSize();
      // Seeing-agent channel: hand the capture to the MODEL too, downscaled
      // (≤1200px wide) and JPEG-compressed so a screenshot costs a bounded
      // number of image tokens instead of a full-res PNG.
      const forModel = width > 1200 ? image.resize({ width: 1200 }) : image;
      const jpegBase64 = forModel.toJPEG(80).toString('base64');
      return {
        content:
          `Captured screenshot of ${url} (${width}x${height}px).\nSaved to: ${outPath}\nFile size: ${png.length} bytes.\nThe screenshot is attached — inspect it before claiming the page looks right.`,
        images: [{ mediaType: 'image/jpeg', base64: jpegBase64 }],
        display: {
          kind: 'image',
          mediaType: 'image/jpeg',
          base64: jpegBase64,
          caption: `${url} · ${width}×${height}`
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
/* Helpers for agent browser tools                                     */
/* ------------------------------------------------------------------ */

/**
 * Retrieve the AgentBrowser from ToolContext.
 * All agent-browser tools call this to get a shared instance.
 */
function getAgentBrowser(ctx: Parameters<Tool['execute']>[1]): AgentBrowser {
  if (!ctx.agentBrowser) {
    throw new Error(
      'AgentBrowser is not available in this context. ' +
        'Ensure it is wired in via registerChatHandlers.'
    );
  }
  return ctx.agentBrowser;
}

/* ------------------------------------------------------------------ */
/* browser_navigate                                                     */
/* ------------------------------------------------------------------ */

export const browserNavigateTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser_navigate',
    description:
      'Navigate the hidden agent browser window to a URL and wait for the page to finish loading. Returns the page title after navigation.',
    input_schema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'URL to navigate to (must include protocol, e.g. https://).'
        }
      },
      required: ['url']
    }
  },
  async execute(input, ctx) {
    const url = String(input['url']).trim();
    try {
      await assertAgentViewable(url, ctx, await allowedHosts(ctx));
      const browser = getAgentBrowser(ctx);
      await browser.navigate(url);
      const win = await browser.getOrCreate();
      const title = win.webContents.getTitle();
      return { content: `Navigated to ${url}. Page title: "${title}".` };
    } catch (err) {
      return {
        content: `browser_navigate failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/* ------------------------------------------------------------------ */
/* browser_screenshot                                                   */
/* ------------------------------------------------------------------ */

export const browserScreenshotTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser_screenshot',
    description:
      'Capture the agent browser window AS IT CURRENTLY IS — after your browser_navigate / browser_click / browser_type interactions — and see the screenshot. Use this mid-session to verify interactive state; use take_screenshot for a fresh one-shot capture of a URL.',
    input_schema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  async execute(_input, ctx) {
    // No URL input, no navigation — captures whatever the session window
    // already shows, so the SSRF gate ran at browser_navigate time.
    try {
      const browser = getAgentBrowser(ctx);
      const shot = await browser.screenshot();
      const { nativeImage } = await import('electron');
      const img = nativeImage.createFromBuffer(Buffer.from(shot.base64, 'base64'));
      const forModel = shot.width > 1200 ? img.resize({ width: 1200 }) : img;
      const jpegBase64 = forModel.toJPEG(80).toString('base64');
      return {
        content:
          `Captured the agent browser window (${shot.width}x${shot.height}px).\nSaved to: ${shot.path}\nThe screenshot is attached — inspect it before claiming the state is right.`,
        images: [{ mediaType: 'image/jpeg', base64: jpegBase64 }],
        display: {
          kind: 'image',
          mediaType: 'image/jpeg',
          base64: jpegBase64,
          caption: `agent browser · ${shot.width}×${shot.height}`
        }
      };
    } catch (err) {
      return {
        content: `browser_screenshot failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
