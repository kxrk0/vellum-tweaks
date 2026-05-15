/**
 * Per-chat scope sticky — local-only, localStorage-persisted. Each chat
 * session can pin a short note ("focused on auth migration", "performance
 * fixes only", "stay inside src/main/ipc/"). The ChatInput send pipeline
 * prepends it to every outgoing user message as a `[Scope: …]` line so
 * the agent sees the constraint, while the rendered turn keeps showing
 * just the user's typed text.
 *
 * Cleared by `/scope` (no args) or by deleting the chat.
 */

import { create } from 'zustand';

const STORAGE_KEY = 'vellum:scopes';

function load(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function persist(scopes: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scopes));
  } catch {
    /* quota or disabled — ignore */
  }
}

interface ScopeState {
  scopes: Record<string, string>;
  get(chatId: string | null): string;
  set(chatId: string, text: string): void;
  clear(chatId: string): void;
}

export const useScope = create<ScopeState>((set, get) => ({
  scopes: load(),
  get(chatId) {
    if (!chatId) return '';
    return get().scopes[chatId] ?? '';
  },
  set(chatId, text) {
    set((s) => {
      const next = { ...s.scopes, [chatId]: text };
      persist(next);
      return { scopes: next };
    });
  },
  clear(chatId) {
    set((s) => {
      if (!(chatId in s.scopes)) return s;
      const next = { ...s.scopes };
      delete next[chatId];
      persist(next);
      return { scopes: next };
    });
  },
}));

/**
 * Build the outgoing message text by prepending the chat's scope (when
 * present) as a single-line markdown comment. The renderer-side turn
 * display still uses the raw user text — only what gets sent to the
 * agent goes through this transform.
 */
export function applyScope(chatId: string | null, text: string): string {
  if (!chatId) return text;
  const scope = useScope.getState().get(chatId).trim();
  if (!scope) return text;
  return `[Scope: ${scope}]\n\n${text}`;
}
