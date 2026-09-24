import { useEffect } from 'react';
import { usePreview } from '@/stores/preview';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { useLayout } from '@/stores/layout';
import { toFileUrl, basename } from '@/lib/preview-url';

/**
 * PreviewWatcher — headless feed for the Preview tab. Two signals surface a
 * running site the way Codex does:
 *   1. dev servers sniffed from terminal output (polled), and
 *   2. HTML files the agent just wrote (from the tool-call stream).
 * A genuinely new source opens the rail to Preview — but only if the rail is
 * closed or already on Preview, so it never yanks the user off another tab.
 * Re-writing an HTML file that's already the active source reloads it, so the
 * preview tracks the agent's edits live.
 */

const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
]);

const POLL_MS = 4000;

/** Open the rail to Preview unless the user is actively on a different tab. */
function surfacePreview(): void {
  const { railOpen, railTab, setRailOpen, setRailTab } = useLayout.getState();
  if (!railOpen || railTab === 'preview') {
    setRailTab('preview');
    setRailOpen(true);
    window.dispatchEvent(new CustomEvent('vlm:preview-ensure-width'));
  }
}

export function PreviewWatcher() {
  // The preview follows the conversation. A dev server and a sandbox file
  // belong to the chat that produced them; the panel used to keep showing the
  // previous chat's app after a switch — a new conversation opening onto
  // somebody else's page (user screenshot 2026-09-14).
  const activeChatId = useChatSessions((s) => s.activeChatId);
  useEffect(() => {
    usePreview.getState().bindChat(activeChatId);
  }, [activeChatId]);

  // Dev-server poll.
  useEffect(() => {
    let stopped = false;
    const poll = async (): Promise<void> => {
      try {
        const urls = await window.api.preview.devServers();
        if (stopped) return;
        if (usePreview.getState().setDevServers(urls)) surfacePreview();
      } catch {
        /* transient IPC failure — next tick retries */
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, []);

  // Writes from the tool-call stream: HTML writes register/refresh a source;
  // any other write refreshes an active file preview (its CSS/JS/assets may
  // have changed). Reloads are trailing-debounced so a multi-file turn yields
  // one refresh, not one per file.
  useEffect(() => {
    const seen = new Set<string>();
    // Prime with whatever is already present so a session switch doesn't
    // replay old writes as "new".
    for (const tc of Object.values(useChat.getState().toolCalls)) seen.add(tc.id);

    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = (): void => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => usePreview.getState().requestReload(), 350);
    };

    // The store has no selector middleware, so the subscription sees every
    // write — a streaming turn fires it thousands of times, and each pass
    // built an array of every tool call in the chat to look for a new write.
    // The map is replaced wholesale when it changes, so its identity is the
    // whole question.
    let lastSeenCalls: unknown = null;
    // `contextEpoch` moves when a conversation is loaded or reset. The calls
    // that arrive with it are that conversation's history: replaying them as
    // new writes reopened an old page against whatever root was bound at the
    // time — after a restart, none, so `file:///index.html` and
    // ERR_FILE_NOT_FOUND. The chat's own pages come back from the preview
    // store, which remembers them.
    let epoch = useChat.getState().contextEpoch;

    const unsub = useChat.subscribe((state) => {
      if (state.toolCalls === lastSeenCalls) return;
      lastSeenCalls = state.toolCalls;
      if (state.contextEpoch !== epoch) {
        epoch = state.contextEpoch;
        for (const id of Object.keys(state.toolCalls)) seen.add(id);
        return;
      }
      const root = state.workspaceRoot;
      for (const tc of Object.values(state.toolCalls)) {
        if (seen.has(tc.id)) continue;
        if (tc.status !== 'success' || tc.isError) continue;
        if (!WRITE_TOOLS.has(tc.name)) continue;
        const p = tc.finalInput?.['path'];
        if (typeof p !== 'string') continue;
        seen.add(tc.id);
        if (/\.html?$/i.test(p)) {
          const url = toFileUrl(p, root);
          if (usePreview.getState().addFileSource(url, basename(p))) surfacePreview();
          else scheduleReload();
        } else {
          // A non-HTML edit only matters if a static file preview is live —
          // a dev server hot-reloads itself.
          const st = usePreview.getState();
          if (st.sources.find((s) => s.id === st.activeId)?.kind === 'file') scheduleReload();
        }
      }
    });
    return () => { if (reloadTimer) clearTimeout(reloadTimer); unsub(); };
  }, []);

  return null;
}
