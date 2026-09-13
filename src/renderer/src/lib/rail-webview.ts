/**
 * The rail's live `<webview>`, reachable from outside the panel that owns it.
 *
 * The agent's browser commands arrive over IPC, not through React, so the
 * listener that handles them needs the guest element without being anywhere
 * near PreviewPanel in the tree. A module-level ref is the whole mechanism:
 * the panel registers on attach and clears on unmount, and there is only ever
 * one of these on screen.
 */

export interface RailWebview extends HTMLElement {
  loadURL(url: string): Promise<void>;
  reload(): void;
  getURL(): string;
  getTitle(): string;
  isLoading(): boolean;
  capturePage(): Promise<{
    toDataURL(): string;
    getSize(): { width: number; height: number };
    resize(o: { width: number }): { toDataURL(): string; getSize(): { width: number; height: number } };
  }>;
  executeJavaScript(code: string): Promise<unknown>;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  sendInputEvent?(event: Record<string, unknown>): void;
}

let current: RailWebview | null = null;
const waiters: Array<(w: RailWebview) => void> = [];

export function setRailWebview(w: RailWebview | null): void {
  current = w;
  if (!w) return;
  while (waiters.length) waiters.shift()!(w);
}

export function getRailWebview(): RailWebview | null {
  return current;
}

/**
 * Resolve once the panel has attached a guest, or null if it never does.
 * Used after opening the Browser tab: the element does not exist until React
 * has rendered it and Electron has attached the guest.
 */
export function waitForRailWebview(timeoutMs = 8_000): Promise<RailWebview | null> {
  if (current) return Promise.resolve(current);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const i = waiters.indexOf(push);
      if (i >= 0) waiters.splice(i, 1);
      resolve(null);
    }, timeoutMs);
    const push = (w: RailWebview): void => {
      clearTimeout(timer);
      resolve(w);
    };
    waiters.push(push);
  });
}

/**
 * Resolve when the guest is no longer loading. `did-finish-load` is the
 * signal; the poll is the floor, because a navigation that completed before
 * the listener attached would otherwise wait out the whole budget.
 */
export function waitForLoad(w: RailWebview, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearInterval(poll);
      clearTimeout(timer);
      w.removeEventListener('did-finish-load', finish);
      w.removeEventListener('did-fail-load', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const poll = setInterval(() => {
      try {
        if (!w.isLoading()) finish();
      } catch {
        /* the guest is not attached yet */
      }
    }, 120);
    w.addEventListener('did-finish-load', finish);
    w.addEventListener('did-fail-load', finish);
  });
}
