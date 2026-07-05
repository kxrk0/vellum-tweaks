import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import { assertPublicHttpUrl } from '../core/net-guard';
import type { Tool } from './types';
import type { AgentBrowser } from '../browser/agent-browser';

/* ------------------------------------------------------------------ */
/* take_screenshot                                                      */
/* ------------------------------------------------------------------ */

export const takeScreenshotTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'take_screenshot',
    description:
      'Navigate to a URL in a hidden browser window, capture the rendered page as a PNG screenshot, save it to disk, and return the file path and dimensions. The image file can be referenced in follow-up messages.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to capture (must include protocol, e.g. https://).' },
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
    // Reject file:// and internal/loopback/metadata targets before load —
    // UNLESS the workspace's .vellum/env.yaml explicitly allowlists the host
    // (the design-loop case: the agent screenshots the local dev server).
    // User-committed config, not model-controlled, so it can open this gate.
    let hostAllowed = false;
    try {
      const root = ctx.workspace.getRoot();
      if (root) {
        const { loadEnvManifest } = await import('../env-manifest/loader');
        const manifest = await loadEnvManifest(root);
        const host = new URL(url).host; // host includes :port
        hostAllowed =
          manifest.allowedHosts.includes(host) ||
          manifest.allowedHosts.includes(new URL(url).hostname);
      }
    } catch { /* malformed URL falls through to the assert below */ }
    if (!hostAllowed) await assertPublicHttpUrl(url);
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
/* open_in_browser                                                      */
/* ------------------------------------------------------------------ */

export const openInBrowserTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'open_in_browser',
    description: 'Open a URL in the user\'s default web browser.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open (must include protocol, e.g. https://).' }
      },
      required: ['url']
    }
  },
  async execute(input) {
    const url = String(input['url']).trim();
    try {
      await shell.openExternal(url);
      return { content: `Opened ${url} in default browser.` };
    } catch (err) {
      return {
        content: `Failed to open ${url}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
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
/* browser_click                                                        */
/* ------------------------------------------------------------------ */

export const browserClickTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser_click',
    description:
      'Click the first element in the agent browser window that matches a CSS selector.',
    input_schema: {
      type: 'object',
      properties: {
        selector: {
          type: 'string',
          description: 'CSS selector of the element to click.'
        }
      },
      required: ['selector']
    }
  },
  async execute(input, ctx) {
    const selector = String(input['selector']).trim();
    try {
      const browser = getAgentBrowser(ctx);
      await browser.click(selector);
      return { content: `Clicked element matching "${selector}".` };
    } catch (err) {
      return {
        content: `browser_click failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/* ------------------------------------------------------------------ */
/* browser_type                                                         */
/* ------------------------------------------------------------------ */

export const browserTypeTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser_type',
    description:
      'Set the value of an input/textarea in the agent browser window and dispatch input + change events so JS frameworks react.',
    input_schema: {
      type: 'object',
      properties: {
        selector: {
          type: 'string',
          description: 'CSS selector of the input or textarea element.'
        },
        text: {
          type: 'string',
          description: 'Text to type into the element.'
        }
      },
      required: ['selector', 'text']
    }
  },
  async execute(input, ctx) {
    const selector = String(input['selector']).trim();
    const text = String(input['text'] ?? '');
    try {
      const browser = getAgentBrowser(ctx);
      await browser.type(selector, text);
      return { content: `Typed ${text.length} characters into "${selector}".` };
    } catch (err) {
      return {
        content: `browser_type failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/* ------------------------------------------------------------------ */
/* browser_get_html                                                     */
/* ------------------------------------------------------------------ */

const HTML_TRUNCATE_BYTES = 32 * 1024; // 32 KB

export const browserGetHtmlTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'browser_get_html',
    description:
      'Return the outerHTML of a CSS-selector-matched element in the agent browser, or the full document HTML when no selector is provided. Result is truncated to 32 KB.',
    input_schema: {
      type: 'object',
      properties: {
        selector: {
          type: 'string',
          description: 'CSS selector to scope the HTML retrieval. Omit for full document.'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const selector = input['selector'] !== undefined ? String(input['selector']).trim() : undefined;
    try {
      const browser = getAgentBrowser(ctx);
      const html = await browser.getHtml(selector || undefined);
      const truncated = html.length > HTML_TRUNCATE_BYTES
        ? html.slice(0, HTML_TRUNCATE_BYTES) + '\n… [truncated at 32 KB]'
        : html;
      const target = selector ? `"${selector}"` : 'document';
      return {
        content: `HTML for ${target} (${html.length} chars${html.length > HTML_TRUNCATE_BYTES ? ', truncated' : ''}):\n\n${truncated}`
      };
    } catch (err) {
      return {
        content: `browser_get_html failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/* ------------------------------------------------------------------ */
/* browser_close                                                        */
/* ------------------------------------------------------------------ */

export const browserCloseTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'browser_close',
    description: 'Close and destroy the hidden agent browser window, freeing its resources.',
    input_schema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  async execute(_input, ctx) {
    try {
      const browser = getAgentBrowser(ctx);
      await browser.close();
      return { content: 'Agent browser window closed.' };
    } catch (err) {
      return {
        content: `browser_close failed: ${err instanceof Error ? err.message : String(err)}`,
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
