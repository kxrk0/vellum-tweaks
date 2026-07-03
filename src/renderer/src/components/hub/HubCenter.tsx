/**
 * HubCenter — main surface for Hub mode (GUI-first agent surface).
 *
 * Two states, data-driven off the chat store:
 *   - Welcome: a single calm headline + the composer (nothing else)
 *   - In conversation: ChatTimeline above the composer
 *
 * Deliberately bare in the welcome state (Codex/ChatGPT desktop register):
 * no quick-action cards, no recent-chats grid, no project DNA card. Recent
 * chats live in the sidebar; the bound folder shows as a pill under the
 * input. The agent operates on that folder under the hood — the user
 * reviews changes in-chat rather than through an editor pane.
 */

import { FolderOpen } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { ChatTimeline } from '../ChatTimeline';
import { ChatInput } from '../ChatInput';
import { TerminalPanel } from '../terminal/TerminalPanel';
import { t } from '@/i18n';

export function HubCenter() {
  const turns = useChat((s) => s.turns);
  const hasMessages = turns.length > 0;
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);

  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  const handleOpenFolder = async (): Promise<void> => {
    // openFolder sets the main root + returns the path; mirror into the store
    // so the App effect registers the project and the pill updates.
    const chosen = await window.api?.workspace?.openFolder();
    if (chosen) setWorkspaceRoot(chosen);
  };

  return (
    <main className="vlm-hub-center">
      <div className="vlm-hub-center-stack">
        {hasMessages ? (
          <>
            <div className="vlm-hub-timeline-wrap">
              <ChatTimeline />
            </div>
            <div className="vlm-hub-input-wrap vlm-hub-input-wrap--conversation">
              <ChatInput />
            </div>
          </>
        ) : (
          <div className="vlm-hub-welcome">
            <h1 className="vlm-hub-headline">
              {activeProject ? (
                <>
                  {t('hubc.headlineIn')}
                  <span className="vlm-hub-headline-project">{activeProject.name}</span>
                  {t('hubc.headlineTail')}
                </>
              ) : (
                t('hubc.headline')
              )}
            </h1>

            <div className="vlm-hub-input-wrap">
              <ChatInput />
            </div>

            {!workspaceRoot && (
              <button
                type="button"
                className="vlm-hub-open-cta"
                onClick={() => void handleOpenFolder()}
              >
                <FolderOpen className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                {t('hubc.openFolderCta')}
              </button>
            )}
          </div>
        )}
        {/* Terminal is always reachable — a collapsed bar docks at the bottom on
            the welcome screen too, and Ctrl+` opens it. The shell is lazy, so no
            PTY spawns until the panel is first opened. */}
        <TerminalPanel />
      </div>
    </main>
  );
}
