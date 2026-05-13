import { app, type BrowserWindow } from 'electron';
import path from 'node:path';
import type { DeepLink } from '@shared/types';

export type { DeepLink };

export class DeepLinkRouter {
  private window: BrowserWindow | null = null;
  private pending: DeepLink[] = [];
  private handler: ((link: DeepLink) => void) | null = null;

  setWindow(window: BrowserWindow) {
    this.window = window;
    window.on('closed', () => { this.window = null; });
    while (this.pending.length) {
      const link = this.pending.shift()!;
      this.dispatch(link);
    }
  }

  setHandler(handler: (link: DeepLink) => void) { this.handler = handler; }

  parse(rawUrl: string): DeepLink {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'vellum:') return { kind: 'unknown', raw: rawUrl };
      const segments = u.pathname.split('/').filter(Boolean);
      // host is the first "category" — e.g. vellum://workspace/open → host='workspace', pathname='/open'
      const host = u.hostname || segments.shift() || '';
      const action = segments.shift() || '';
      if (host === 'workspace' && action === 'open') {
        const p = u.searchParams.get('path');
        if (p) return { kind: 'workspace.open', path: p };
      }
      if (host === 'chat' && action === 'share') {
        const id = segments[0] ?? u.searchParams.get('id');
        if (id) return { kind: 'chat.share', id };
      }
      if (host === 'license' && action === 'activate') {
        const token = u.searchParams.get('token');
        if (token) return { kind: 'license.activate', token };
      }
      return { kind: 'unknown', raw: rawUrl };
    } catch { return { kind: 'unknown', raw: rawUrl }; }
  }

  dispatch(link: DeepLink) {
    if (!this.window || !this.handler) {
      this.pending.push(link);
      return;
    }
    this.handler(link);
  }

  receiveRawUrl(raw: string) {
    this.dispatch(this.parse(raw));
    if (this.window?.isMinimized()) this.window.restore();
    this.window?.focus();
  }
}

export function registerVellumProtocol(router: DeepLinkRouter) {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('vellum', process.execPath, [path.resolve(process.argv[1] ?? '')]);
    }
  } else {
    app.setAsDefaultProtocolClient('vellum');
  }

  // macOS: open-url event must be registered before app.whenReady() for cold-launch
  app.on('open-url', (event, url) => {
    event.preventDefault();
    router.receiveRawUrl(url);
  });

  app.whenReady().then(() => {
    // Windows / Linux cold-launch: protocol URL appears in argv
    const urlArg = process.argv.find((a) => a.startsWith('vellum://'));
    if (urlArg) router.receiveRawUrl(urlArg);
  });
}
