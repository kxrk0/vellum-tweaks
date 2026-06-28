/**
 * HubLayout — top-level shell for Hub mode (Phase 46).
 *
 * Three-row flex column:
 *   ┌─────────────────────────────────────────────┐
 *   │ HubTopBar (36px, drag region)               │
 *   ├────────────┬────────────────────────────────┤
 *   │ HubSidebar │ HubCenter (flex-1)             │
 *   │  (260px)   │                                │
 *   └────────────┴────────────────────────────────┘
 *
 * All overlays from the IDE layout (diffs, tool approval, etc.) are still
 * rendered here because they are triggered by agent events that fire
 * regardless of which layout is active.
 */

import { useEffect } from 'react';
import { useProjects } from '@/stores/projects';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { historyToTurns } from '@/lib/history';
import { HubTopBar } from './HubTopBar';
import { HubSidebar } from './HubSidebar';
import { HubCenter } from './HubCenter';
import { HubStatusBar } from './HubStatusBar';
import { bootstrapExtHost } from '@/stores/exthost';

interface Props {
  /** Overlay elements forwarded from App.tsx (diffs, tool approval, etc.). */
  overlays: React.ReactNode;
}

export function HubLayout({ overlays }: Props) {
  const bootstrapProjects = useProjects((s) => s.bootstrap);
  const loadTurns = useChat((s) => s.loadTurns);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);

  // Bootstrap project list on mount.
  useEffect(() => {
    const unsub = bootstrapProjects();
    return unsub;
  }, [bootstrapProjects]);

  // Bootstrap extension-host state subscription.
  useEffect(() => {
    let dispose = () => {};
    void bootstrapExtHost().then((fn) => { dispose = fn; });
    return () => dispose();
  }, []);

  // Auto-resume the last active chat. Runs once on mount; if main has no
  // persisted id (fresh install / explicit reset) we silently land on the
  // welcome screen instead. Same UI-first / agent-second ordering as the
  // sidebar click flow: paint the transcript immediately, then nudge the
  // main agent to attach to this session in the background.
  useEffect(() => {
    const api = window.api?.chatSessions;
    if (!api?.getLastActive) return;
    let cancelled = false;
    void (async () => {
      try {
        const id = await api.getLastActive();
        if (cancelled || !id) return;
        const history = await api.getHistory(id);
        if (cancelled) return;
        setActiveChatId(id);
        const { turns, toolCalls } = historyToTurns(history);
        loadTurns(turns, toolCalls);
        void api.switch(id).catch((err) => {
          // eslint-disable-next-line no-console
          console.error('[hub] auto-resume switch failed for', id, err);
        });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[hub] auto-resume failed', err);
      }
    })();
    return () => { cancelled = true; };
  }, [loadTurns, setActiveChatId]);

  return (
    <div className="vlm-hub-root">
      <HubTopBar />
      <div className="vlm-hub-body">
        <HubSidebar />
        <HubCenter />
      </div>
      <HubStatusBar />
      {overlays}
    </div>
  );
}
