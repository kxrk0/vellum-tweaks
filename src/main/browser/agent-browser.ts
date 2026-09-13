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
export interface NavigationEvents {
  on(event: string, listener: (...args: unknown[]) => void): void;
  off(event: string, listener: (...args: unknown[]) => void): void;
}

/**
 * Resolve when the page finishes loading; reject on a real main-frame failure or
 * timeout. ALWAYS detaches BOTH listeners on settle — the AgentBrowser window is
 * reused across navigations, and the old code only removed the listener that
 * DIDN'T fire, so the fired one leaked: handlers accumulated on the long-lived
 * webContents (MaxListenersExceededWarning + stale handlers re-firing on every
 * later load). Exported (+ decoupled from Electron types) so it's unit-testable.
 */
export function awaitNavigation(
  events: NavigationEvents,
  load: () => Promise<unknown>,
  url: string,
  timeoutMs = 30_000
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const onLoad = (): void => settle(resolve);
    const onFail = (...args: unknown[]): void => {
      // did-fail-load: (event, errorCode, errorDescription, validatedURL, isMainFrame, …)
      const code = args[1] as number;
      const desc = args[2] as string;
      const isMainFrame = args[4] as boolean;
      // ERR_ABORTED (-3) fires on every cross-origin redirect; sub-frame
      // failures are informational. Both benign — the real did-finish-load
      // arrives after the redirect target loads.
      if (code === -3 || !isMainFrame) return;
      settle(() => reject(new Error(`navigate: failed to load ${url} — ${desc} (${code})`)));
    };

    const timeout = setTimeout(
      () =>
        settle(() =>
          reject(new Error(`navigate: timed out after ${Math.round(timeoutMs / 1000)} s loading ${url}`))
        ),
      timeoutMs
    );

    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      events.off('did-finish-load', onLoad);
      events.off('did-fail-load', onFail);
      fn();
    }

    events.on('did-finish-load', onLoad);
    events.on('did-fail-load', onFail);

    load().catch((err: unknown) => {
      // loadURL rejects on ERR_ABORTED too — same benign redirect case.
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('ERR_ABORTED')) return;
      settle(() => reject(err));
    });
  });
}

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
        sandbox: true,
        // Isolated, non-persistent session — agent browsing keeps no cookies
        // across runs and is walled off from the app's own default session.
        partition: 'agent-browser',
        // webSecurity stays ON: this window loads arbitrary agent-chosen URLs,
        // and a page that can defeat the same-origin policy could read
        // cross-origin/internal resources and exfiltrate them back through
        // executeJavaScript into the conversation.
        webSecurity: true
      }
    });

    // Prevent the window from showing if something triggers it.
    this.window.on('show', () => this.window?.hide());

    return this.window;
  }

  /**
   * Navigate to a URL and wait for the page to finish loading.
   *
   * The URL must ALREADY have passed `assertAgentViewable` — the tool layer
   * owns that check, because only it can see the workspace root and the dev
   * servers this session started, which is what separates "the page the agent
   * just built" from an arbitrary internal address. `browser_navigate` is the
   * single caller and it asserts first.
   */
  async navigate(url: string): Promise<void> {
    const win = await this.getOrCreate();
    await awaitNavigation(
      win.webContents as unknown as NavigationEvents,
      () => win.loadURL(url),
      url
    );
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
   * Passive snapshot for the tool rail's Browser tab — captures the current
   * page WITHOUT creating a window when no session exists (getOrCreate would
   * spawn an empty one) and without writing to the screenshots dir.
   * Returns null when the agent browser has no live window.
   */
  async snapshotIfActive(): Promise<{ base64: string; url: string } | null> {
    const win = this.window;
    if (!win || win.isDestroyed()) return null;
    const image = await win.webContents.capturePage();
    return {
      base64: image.toJPEG(75).toString('base64'),
      url: win.webContents.getURL(),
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
