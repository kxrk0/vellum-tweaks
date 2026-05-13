import { create } from 'zustand';
import type { TerminalSessionMeta } from '@shared/types';

const OUTPUT_CAP = 100 * 1024; // 100 KB per session
const SCROLLBACK_KEY = 'vellum.terminal.scrollback';
const SCROLLBACK_LINES = 1000;

/* ------------------------------------------------------------------ */
/* localStorage scrollback helpers                                     */
/* ------------------------------------------------------------------ */

function readScrollback(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SCROLLBACK_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeScrollback(data: Record<string, string>): void {
  try {
    localStorage.setItem(SCROLLBACK_KEY, JSON.stringify(data));
  } catch {
    /* storage quota — silently ignore */
  }
}

/**
 * Trim a raw output buffer to the last `n` lines. We split on \n and
 * rejoin — ANSI control sequences on the same line are kept intact.
 */
function trimToLines(buf: string, n: number): string {
  const lines = buf.split('\n');
  if (lines.length <= n) return buf;
  return lines.slice(lines.length - n).join('\n');
}

function persistBuffer(id: string, buf: string): void {
  const all = readScrollback();
  all[id] = trimToLines(buf, SCROLLBACK_LINES);
  writeScrollback(all);
}

function dropScrollback(id: string): void {
  const all = readScrollback();
  delete all[id];
  writeScrollback(all);
}

function getScrollback(id: string): string {
  return readScrollback()[id] ?? '';
}

/* ------------------------------------------------------------------ */
/* Store                                                                */
/* ------------------------------------------------------------------ */

interface TerminalState {
  sessions: TerminalSessionMeta[];
  activeId: string | null;
  /**
   * Last 100 KB of output per session. Used to restore xterm content when
   * a tab is unmounted and remounted (e.g. switching tabs). The xterm
   * instance itself holds scrollback while it's alive — this buffer is the
   * offline copy.
   */
  outputBuffers: Map<string, string>;

  addSession: (meta: TerminalSessionMeta) => void;
  removeSession: (id: string) => void;
  setActive: (id: string | null) => void;
  appendOutput: (id: string, data: string) => void;
  updateMeta: (meta: TerminalSessionMeta) => void;
}

export const useTerminal = create<TerminalState>((set) => ({
  sessions: [],
  activeId: null,
  outputBuffers: new Map(),

  addSession: (meta) =>
    set((s) => {
      const next = new Map(s.outputBuffers);
      // Hydrate from localStorage scrollback for sessions that survive reload.
      const persisted = getScrollback(meta.id);
      next.set(meta.id, persisted);
      return {
        sessions: [...s.sessions, meta],
        outputBuffers: next,
        // Auto-focus the new session.
        activeId: meta.id
      };
    }),

  removeSession: (id) =>
    set((s) => {
      const next = new Map(s.outputBuffers);
      next.delete(id);
      dropScrollback(id);
      const remaining = s.sessions.filter((sess) => sess.id !== id);
      const newActive =
        s.activeId === id
          ? (remaining[remaining.length - 1]?.id ?? null)
          : s.activeId;
      return { sessions: remaining, outputBuffers: next, activeId: newActive };
    }),

  setActive: (id) => set({ activeId: id }),

  appendOutput: (id, data) =>
    set((s) => {
      const existing = s.outputBuffers.get(id) ?? '';
      let updated = existing + data;
      if (updated.length > OUTPUT_CAP) {
        updated = updated.slice(updated.length - OUTPUT_CAP);
      }
      const next = new Map(s.outputBuffers);
      next.set(id, updated);
      // Persist to localStorage for scrollback recovery across tab switches
      // and app reloads. We write on every append (cheap — localStorage is sync).
      persistBuffer(id, updated);
      return { outputBuffers: next };
    }),

  updateMeta: (meta) =>
    set((s) => ({
      sessions: s.sessions.map((sess) => (sess.id === meta.id ? meta : sess))
    }))
}));
