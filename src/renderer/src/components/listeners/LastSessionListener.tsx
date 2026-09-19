import { useEffect, useRef } from 'react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { openSession } from '@/components/hub/ProjectsSection';
import { pickSessionToRestore } from '@/lib/restore-session';

/**
 * Reopens the conversation the user quit in.
 *
 * `chatSessions.getLastActive` has existed — handled, validated, bridged —
 * with no caller, so every relaunch landed on the welcome screen while main
 * was holding the id of the chat the user had been three turns into.
 *
 * Headless, mounted once in HubLayout. It waits for the sidebar's session list
 * because the id has to be checked against it, and it steps aside the moment
 * anything else has chosen a chat: a click, a deep link, a new chat. Moving a
 * user who is already somewhere is worse than not restoring at all.
 */
export function LastSessionListener() {
  const loading = useChatSessions((s) => s.loading);
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);
  const done = useRef(false);

  useEffect(() => {
    if (done.current || loading || activeChatId || sessions.length === 0) return;
    let cancelled = false;

    void (async () => {
      const lastActive = await window.api.chatSessions.getLastActive().catch(() => null);
      if (cancelled) return;
      // Re-read the stores: the await is where a click or a deep link lands.
      const live = useChatSessions.getState();
      const target = pickSessionToRestore({
        loading: live.loading,
        activeChatId: live.activeChatId,
        sessions: live.sessions,
        lastActive,
        done: done.current,
      });
      if (!target) return;
      done.current = true;
      // The same door every other session switch goes through — it rebinds the
      // workspace to the chat's project before switching, which a bare
      // setActiveChatId would skip.
      await openSession(target, loadTurns, setActiveChatId);
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, sessions, activeChatId, loadTurns, setActiveChatId]);

  return null;
}
