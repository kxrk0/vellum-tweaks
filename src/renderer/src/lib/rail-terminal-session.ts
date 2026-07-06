/**
 * The rail's embedded terminal owns a DEDICATED PTY session — attaching one
 * session to two xterms splits its output stream, so the bottom dock must
 * never adopt this id (and vice versa). The id lives in localStorage so both
 * the dock's reattach filter and the rail's reload path survive a refresh.
 */

const LS_KEY = 'vlm-rail-terminal-session';

export function getRailTerminalSessionId(): string | null {
  try {
    return localStorage.getItem(LS_KEY);
  } catch {
    return null;
  }
}

export function setRailTerminalSessionId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LS_KEY, id);
    else localStorage.removeItem(LS_KEY);
  } catch {
    /* private mode — the dock may adopt the session after a reload; harmless
       compared to crashing the rail terminal. */
  }
}
