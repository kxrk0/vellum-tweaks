import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app, BrowserWindow } from 'electron';

/**
 * AgentBrowser — a single hidden BrowserWindow the agent controls
 * programmatically via selector-based DOM operations.
 *
 * Phase 28B v1: selector-based control (navigate / click / type / getHtml /
 * screenshot / waitForSelector). Full Computer Use API integration (pixel-level
 * control via `tools: [{ type: 'computer_20241022', ... }]`) is deferred to
 * a future phase — that requires passing screen images + action coordinates
 * directly to the Anthropic API rather than the DOM-abstraction approach here.
 */
export class AgentBrowser {
  private window: BrowserWindow | null = null;

  /**
   * Return the existing hidden window, creating it if necessary.
   * The window is offscreen and never shown to the user.
   */
  async getOrCreate(): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) {
      return this.window;
    }

    this.window = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        // Allow cross-origin pages (common for agent use-cases like scraping
        // or interacting with third-party sites).
        webSecurity: false
      }
    });

    // Prevent the window from showing if something triggers it.
    this.window.on('show', () => this.window?.hide());

    return this.window;
  }

  /** Navigate to a URL and wait for the page to finish loading. */
  async navigate(url: string): Promise<void> {
    const win = await this.getOrCreate();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        fn();
      };

      const timeout = setTimeout(
        () => settle(() => reject(new Error(`navigate: timed out after 30 s loading ${url}`))),
        30_000
      );

      const onLoad = (): void => {
        clearTimeout(timeout);
        win.webContents.off('did-fail-load', onFail);
        settle(resolve);
      };
      const onFail = (_e: Electron.Event, code: number, desc: string, _u: string, isMainFrame: boolean): void => {
        // ERR_ABORTED (-3) fires on every cross-origin redirect AND on iframe
        // navigations that the main frame doesn't care about. Treat it as
        // benign: the real `did-finish-load` will fire after the redirect
        // target loads. Sub-frame failures are also informational.
        if (code === -3 || !isMainFrame) return;
        clearTimeout(timeout);
        win.webContents.off('did-finish-load', onLoad);
        settle(() => reject(new Error(`navigate: failed to load ${url} — ${desc} (${code})`)));
      };

      win.webContents.on('did-finish-load', onLoad);
      win.webContents.on('did-fail-load', onFail);

      win.loadURL(url).catch((err) => {
        // loadURL rejects on ERR_ABORTED too — same benign redirect case.
        if (typeof err?.message === 'string' && err.message.includes('ERR_ABORTED')) return;
        settle(() => reject(err));
      });
    });
  }

  /**
   * Click the first element matching `selector`.
   * Throws if the selector resolves to nothing.
   */
  async click(selector: string): Promise<void> {
    const win = await this.getOrCreate();
    const found = await win.webContents.executeJavaScript(
      `(function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`
    ) as boolean;

    if (!found) {
      throw new Error(`click: selector not found: ${selector}`);
    }
  }

  /**
   * Type `text` into the element matching `selector`.
   * Sets value directly (works for inputs/textareas) and dispatches
   * `input` + `change` events so JS frameworks pick up the change.
   */
  async type(selector: string, text: string): Promise<void> {
    const win = await this.getOrCreate();
    const found = await win.webContents.executeJavaScript(
      `(function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.focus();
        el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`
    ) as boolean;

    if (!found) {
      throw new Error(`type: selector not found: ${selector}`);
    }
  }

  /**
   * Return the outerHTML of the element matching `selector`, or the full
   * document HTML when selector is omitted.
   */
  async getHtml(selector?: string): Promise<string> {
    const win = await this.getOrCreate();

    if (!selector) {
      return win.webContents.executeJavaScript(
        'document.documentElement.outerHTML'
      ) as Promise<string>;
    }

    const result = await win.webContents.executeJavaScript(
      `(function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        return el ? el.outerHTML : null;
      })()`
    ) as string | null;

    if (result === null) {
      throw new Error(`get_html: selector not found: ${selector}`);
    }
    return result;
  }

  /**
   * Capture the current viewport as a PNG.
   * Saves to userData/screenshots/ and returns path + base64 + dimensions.
   */
  async screenshot(): Promise<{ path: string; base64: string; width: number; height: number }> {
    const win = await this.getOrCreate();
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    const { width, height } = image.getSize();

    const dir = path.join(app.getPath('userData'), 'screenshots');
    await fs.mkdir(dir, { recursive: true });
    const outPath = path.join(dir, `agent-browser-${Date.now()}.png`);
    await fs.writeFile(outPath, png);

    return {
      path: outPath,
      base64: png.toString('base64'),
      width,
      height
    };
  }

  /**
   * Poll until the selector appears in the DOM or `timeoutMs` elapses.
   * Default timeout: 10 seconds. Poll interval: 200 ms.
   */
  async waitForSelector(selector: string, timeoutMs = 10_000): Promise<void> {
    const win = await this.getOrCreate();
    const deadline = Date.now() + timeoutMs;
    const POLL_MS = 200;

    while (Date.now() < deadline) {
      const found = await win.webContents.executeJavaScript(
        `!!document.querySelector(${JSON.stringify(selector)})`
      ) as boolean;

      if (found) return;

      await new Promise<void>((r) => setTimeout(r, POLL_MS));
    }

    throw new Error(
      `wait_for_selector: "${selector}" did not appear within ${timeoutMs} ms`
    );
  }

  /** Destroy the hidden window and release resources. */
  async close(): Promise<void> {
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}
