import type { DeepLink } from '@shared/types';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { openSession } from '@/components/hub/ProjectsSection';

function toast(tone: 'success' | 'error' | 'info', message: string): void {
  window.dispatchEvent(new CustomEvent('vlm:toast', { detail: { tone, message } }));
}

export function handleDeepLink(link: DeepLink): void {
  switch (link.kind) {
    case 'workspace.open':
      // Switch to the path embedded in the URL. Bare openFolder() pops the
      // OS picker and discards link.path entirely, which made the URL
      // meaningless.
      void (async () => {
        const target = link.path;
        if (!target) {
          await window.api.workspace?.openFolder?.();
          return;
        }
        const ok = await window.api.workspace?.openAtPath?.(target);
        if (!ok) {
          toast('error', `Could not open workspace at ${target}`);
          return;
        }
        useChat.getState().setWorkspaceRoot(target);
      })();
      break;
    case 'chat.share': {
      // Treat a chat.share intent as "open this chat session" — that's the
      // payload that `/copy-link` actually ships. The previous handler routed
      // to a #/share/<id> stub route that the renderer doesn't even render,
      // so the link silently did nothing.
      const sessions = useChatSessions.getState().sessions;
      const match = sessions.find((s) => s.id === link.id);
      if (!match) {
        toast('error', `Chat ${link.id.slice(0, 8)}… is not in this Vellum install`);
        return;
      }
      const setActive = useChatSessions.getState().setActiveChatId;
      const loadTurns = useChat.getState().loadTurns;
      void openSession(match.id, loadTurns, setActive);
      break;
    }
    case 'license.activate':
      // Worker B handles this event — emit a custom event so LicenseProvider
      // can pick it up without coupling to this handler.
      window.dispatchEvent(
        new CustomEvent('vellum:license.activate', { detail: { token: link.token } })
      );
      break;
    case 'unknown':
      console.warn('[vellum] unknown deep link:', link.raw);
      break;
  }
}
