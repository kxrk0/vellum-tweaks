/**
 * HubCenter — main surface for Hub mode.
 *
 * Two states:
 *   - Welcome: large headline + chat input + connector cards (no active messages)
 *   - In conversation: ChatTimeline above the input, connector cards hidden
 *
 * The transition is purely data-driven: if the chat store has messages,
 * we're "in conversation". The existing ChatTimeline and ChatInput
 * components are reused unchanged — they work without the IDE sidebar.
 */

import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { ChatTimeline } from '../ChatTimeline';
import { ChatInput } from '../ChatInput';
import { ConnectorCards } from './ConnectorCards';

function projectDisplayName(name: string | null | undefined): string {
  if (!name) return 'your project';
  return name;
}

export function HubCenter() {
  const turns = useChat((s) => s.turns);
  const hasMessages = turns.length > 0;

  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <main className="vlm-hub-center">
      {hasMessages ? (
        /* In-conversation state */
        <>
          <div className="vlm-hub-timeline-wrap">
            <ChatTimeline />
          </div>
          <div className="vlm-hub-input-wrap vlm-hub-input-wrap--conversation">
            <ChatInput />
          </div>
        </>
      ) : (
        /* Welcome state */
        <div className="vlm-hub-welcome">
          <h1 className="vlm-hub-headline">
            What should we work on
            {activeProject ? (
              <>
                {' in '}
                <span className="vlm-hub-headline-project">
                  {projectDisplayName(activeProject.name)}
                </span>
                {'?'}
              </>
            ) : (
              '?'
            )}
          </h1>

          <div className="vlm-hub-input-wrap">
            <ChatInput />
          </div>

          <ConnectorCards />
        </div>
      )}
    </main>
  );
}
