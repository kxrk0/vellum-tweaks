import { describe, it, expect, vi } from 'vitest';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Where the capture window ends up after following redirects. */
const guest = vi.hoisted(() => ({ finalUrl: '' }));

const fakeImage = {
  getSize: () => ({ width: 800, height: 600 }),
  toBitmap: () => Buffer.alloc(800 * 600 * 4, 1),
  toPNG: () => Buffer.alloc(16),
  toJPEG: () => Buffer.alloc(8),
  resize: () => fakeImage,
};

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vellum-browser-guard-test' },
  nativeImage: { createFromBuffer: () => fakeImage },
  BrowserWindow: class {
    destroyed = false;
    webContents = {
      once: (event: string, cb: (...a: unknown[]) => void) => {
        if (event === 'did-finish-load') setTimeout(() => cb(), 0);
      },
      getURL: () => guest.finalUrl,
      capturePage: async () => fakeImage,
    };
    loadURL = async (): Promise<void> => undefined;
    isDestroyed = (): boolean => this.destroyed;
    destroy = (): void => {
      this.destroyed = true;
    };
  },
}));

import { browserTool, takeScreenshotTool } from './browser-tools';
import type { ToolContext } from './types';
import type { WorkspaceService } from '../workspace/service';

const ROOT = process.platform === 'win32' ? 'C:\\work\\project' : '/work/project';

/**
 * The guard runs on `navigate` and only on `navigate`, which is one hop short
 * of what it is for. Three calls, all allowed in agent mode under the default
 * bypass permission mode:
 *
 *   1. navigate to `file:///<workspace>/index.html` — legitimately allowed
 *   2. eval `location.href='http://169.254.169.254/latest/meta-data/…'` —
 *      nothing checks an eval, and top-level navigation from inside the page
 *      is not a navigate action
 *   3. read — the cloud-metadata document comes back as text
 *
 * A redirect chased by the page does the same thing without any eval. So the
 * rule has to be stated where the content is handed over, not only where a
 * navigation is asked for: the agent may read only what it may open.
 */

function ctxOver(): ToolContext {
  const workspace = {
    getRoot: () => ROOT,
    resolvePath: (p: string) => {
      const abs = path.resolve(ROOT, p);
      if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) throw new Error('escapes');
      return abs;
    },
  } as unknown as WorkspaceService;
  return {
    workspace,
    terminal: { getDevServers: () => [] },
  } as unknown as ToolContext;
}

/** A bridge that reports whatever page the guest ended up on. */
function bridgeOn(url: string, text = 'SECRET-ACCESS-KEY') {
  return {
    available: () => true,
    run: vi.fn(async () => ({ ok: true, url, text, title: 'page' })),
  };
}

describe('the browser hands over only what the guard would have opened', () => {
  it('refuses to read a page the guest navigated to on its own', async () => {
    const ctx = ctxOver();
    (ctx as { railBrowser?: unknown }).railBrowser = bridgeOn(
      'http://169.254.169.254/latest/meta-data/iam/security-credentials/'
    );

    const result = await browserTool.execute({ action: 'read' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).not.toContain('SECRET-ACCESS-KEY');
    expect(result.content).toMatch(/169\.254\.169\.254/);
  });

  it('refuses an eval whose value comes back from a page it could not have opened', async () => {
    const ctx = ctxOver();
    (ctx as { railBrowser?: unknown }).railBrowser = bridgeOn('http://10.0.0.5/admin', 'internal');

    const result = await browserTool.execute(
      { action: 'eval', expression: 'document.body.innerText' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(result.content).not.toContain('internal');
  });

  it('still reads the page the agent is allowed to be on', async () => {
    const ctx = ctxOver();
    const fileUrl = pathToFileURL(path.join(ROOT, 'index.html')).toString();
    (ctx as { railBrowser?: unknown }).railBrowser = bridgeOn(fileUrl, 'Hello world');

    const result = await browserTool.execute({ action: 'read' }, ctx);

    expect(result.isError).toBeUndefined();
    expect(result.content).toContain('Hello world');
  });

  /**
   * `take_screenshot` has the same shape: the URL is checked, then
   * `win.loadURL` lets Chromium chase redirects wherever they lead and the
   * capture is described as the URL that was asked for.
   */
  it('refuses a capture the page redirected into somewhere unreachable', async () => {
    const ctx = ctxOver();
    guest.finalUrl = 'http://169.254.169.254/latest/meta-data/';

    const result = await takeScreenshotTool.execute(
      { url: 'https://example.com/redirect-me' },
      ctx
    );

    expect(result.isError).toBe(true);
    expect(result.images).toBeUndefined();
    expect(result.content).toMatch(/169\.254\.169\.254/);
  });

  it('captures normally when the page stayed where it was sent', async () => {
    const ctx = ctxOver();
    const fileUrl = pathToFileURL(path.join(ROOT, 'index.html')).toString();
    guest.finalUrl = fileUrl;

    const result = await takeScreenshotTool.execute({ url: fileUrl }, ctx);

    expect(result.isError).toBeUndefined();
    expect(result.images?.length).toBe(1);
  });

  it('leaves the actions that return no page content alone', async () => {
    const ctx = ctxOver();
    (ctx as { railBrowser?: unknown }).railBrowser = bridgeOn('http://169.254.169.254/');

    // `state` reports where the guest IS — that is how the model notices it
    // moved, and it carries nothing off the page.
    const result = await browserTool.execute({ action: 'state' }, ctx);

    expect(result.isError).toBeUndefined();
  });
});
