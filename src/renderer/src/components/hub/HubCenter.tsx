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

import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import { useChatSessions } from '@/stores/chat-sessions';
import { useBackground } from '@/stores/background';
import { useProjects } from '@/stores/projects';
import { ChatTimeline } from '../ChatTimeline';
import { ChatInput } from '../ChatInput';
import { openReviewChanges } from '@/lib/open-changes';
import { TypedHeadline } from './TypedHeadline';
import { useGit } from '@/stores/git';
import { PendingQuestion } from '../chat/PendingQuestion';
import { PlanDock } from '../chat/PlanDock';
import { SideAnswerDock } from '../chat/SideAnswerDock';
import { ChatTasksDock } from '../chat/ChatTasksDock';
import { TerminalPanel } from '../terminal/TerminalPanel';
import { t, pluralKey, useT, type TranslationKey } from '@/i18n';
import type { SuggestedTask } from '@shared/types';

/** Rotating slash hint under the empty-state composer — one quiet line,
 *  deterministic rotation (persisted index), click fills the composer. */
const SLASH_TIPS: ReadonlyArray<{ cmd: string; what: TranslationKey }> = [
  { cmd: '/plan', what: 'hubc.tip.plan' },
  { cmd: '/design', what: 'hubc.tip.design' },
  { cmd: '/fix-tests', what: 'hubc.tip.fixTests' },
  { cmd: '/review-pr', what: 'hubc.tip.reviewPr' },
  { cmd: '/continue-bg', what: 'hubc.tip.continueBg' },
];

function SlashTipLine() {
  // The hook, not `t`: this line paints before a non-English dictionary has
  // loaded, and `t` would leave it in English until something else re-rendered.
  const tt = useT();
  const [tip] = useState(() => {
    let idx = 0;
    try {
      idx = (Number(localStorage.getItem('vlm-tip-idx') ?? '0') + 1) % SLASH_TIPS.length;
      localStorage.setItem('vlm-tip-idx', String(idx));
    } catch { /* first paint keeps 0 */ }
    return SLASH_TIPS[idx]!;
  });
  return (
    <button
      type="button"
      className="vlm-hub-tipline"
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent('vlm:fill-chat-input', { detail: { text: `${tip.cmd} ` } })
        )
      }
    >
      {tt('hubc.tipUse', { cmd: tip.cmd, what: tt(tip.what) })}
    </button>
  );
}

/**
 * TranscriptBanner — shown when the open chat is a background task's
 * transcript. Typing here would run the agent in the MAIN workspace, not
 * the task's worktree — an easy foot-gun. The banner says so and routes
 * continuation through /follow-up (which adopts the worktree).
 */
function TranscriptBanner() {
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const task = useBackground((s) =>
    activeChatId ? s.tasks.find((bt) => bt.chatId === activeChatId) : undefined
  );
  if (!task) return null;
  const running = task.status === 'running' || task.status === 'pending';
  return (
    <div className="relative mx-auto mb-2 flex w-full max-w-[var(--vlm-chat-col)] items-center gap-2 overflow-hidden rounded-lg border border-[var(--border-faint)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px] text-text-tertiary">
      {running && <div className="vlm-busy-line" aria-hidden />}
      <Archive size={12} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {running ? t('chat.transcriptRunningNote') : t('chat.transcriptNote')}
      </span>
      {task.branch && (
        <button
          type="button"
          className="shrink-0 font-mono text-[11px] text-text-secondary underline decoration-dotted underline-offset-2 hover:text-text-primary"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('vlm:fill-chat-input', {
                detail: { text: `/follow-up ${task.id.slice(0, 8)} ` },
              })
            )
          }
        >
          /follow-up
        </button>
      )}
    </div>
  );
}

/**
 * One quiet row of workspace-derived task chips under the composer —
 * Codex's welcome-chip register, NOT a card grid (the welcome stays bare).
 * Deterministic templates from churn + git status; click fills the composer
 * via the vlm:fill-chat-input bus so the user can edit before sending.
 *
 * In a repository whose sentinel has no goal yet, the last chip offers one:
 * the sentinel is otherwise only a sidebar section a new user never opens.
 */
export function SuggestedTasks({ workspaceRoot }: { workspaceRoot: string | null }) {
  const tt = useT();
  const [tasks, setTasks] = useState<SuggestedTask[]>([]);
  const [needsGoal, setNeedsGoal] = useState(false);
  const isRepo = useGitConnection((s) => s.loaded && (s.connection?.isRepo ?? false));

  useEffect(() => {
    if (!workspaceRoot || !isRepo) {
      setNeedsGoal(false);
      return;
    }
    let cancelled = false;
    const read = (view: { config: unknown }): void => {
      if (!cancelled) setNeedsGoal(view.config === null);
    };
    window.api.sentinel.get().then(read).catch(() => setNeedsGoal(false));
    const off = window.api.sentinel.onChanged(read);
    return () => {
      cancelled = true;
      off();
    };
  }, [workspaceRoot, isRepo]);

  useEffect(() => {
    if (!workspaceRoot) {
      setTasks([]);
      return;
    }
    let cancelled = false;
    void window.api?.suggestions
      ?.get()
      .then((s) => { if (!cancelled) setTasks(s); })
      .catch(() => { if (!cancelled) setTasks([]); });
    return () => { cancelled = true; };
  }, [workspaceRoot]);

  if (tasks.length === 0 && !needsGoal) return null;

  return (
    <div className="vlm-hub-chips">
      {tasks.map((task) => (
        <button
          key={task.label}
          type="button"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('vlm:fill-chat-input', { detail: { text: task.prompt } })
            )
          }
          className="vlm-focus-ring vlm-hub-chip"
        >
          {task.label}
        </button>
      ))}
      {needsGoal && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('vlm:open-sentinel'))}
          className="vlm-focus-ring vlm-hub-chip"
          title={tt('sentinel.emptyBody')}
        >
          {tt('sentinel.welcomeChip')}
        </button>
      )}
    </div>
  );
}

export function HubCenter() {
  // Whether there is a conversation at all, not what is in it: subscribing to
  // the array re-rendered the whole centre column on every streamed delta, to
  // decide a boolean that changes once.
  const hasMessages = useChat((s) => s.turns.length > 0);
  const sessionLoading = useChat((s) => s.sessionLoading);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const gitStatus = useGit((s) => s.status);

  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;


  /**
   * Opening a session is three steps and only the middle one paints.
   *
   * Reading the transcript is a ~5ms SQLite read; `switch` rebuilds the agent
   * and can take 200ms+. Painting between them showed the conversation and
   * then let the rest of it arrive underneath — a card appearing below what
   * the reader was already reading (user screenshot 2026-09-22). The column
   * waits instead, and the orb is the same mark the transcript uses for work
   * in progress.
   *
   * No timer, no minimum: it ends when the session is actually there. A
   * spinner with a floor of its own would make every switch slower than the
   * work it is covering.
   *
   * The mark turns on the COMPOSITOR, not on a canvas. The transcript's orb is
   * drawn frame by frame by this thread's requestAnimationFrame, and opening a
   * session is exactly when this thread is busy — rebinding the folder,
   * replaying the history, clearing the folder's stores — so the orb showed
   * one frame and held it (user screenshot 2026-09-30). A CSS rotation is
   * carried by the compositor and keeps turning while the page is blocked.
   */
  if (sessionLoading) {
    return (
      <main className="vlm-hub-center">
        <div className="vlm-hub-center-stack">
          <div className="vlm-hub-loading" role="status" aria-busy="true" aria-live="polite">
            <OpeningMark />
            <span className="vlm-hub-loading-text">{t('hub.openingSession')}</span>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="vlm-hub-center">
      <div className="vlm-hub-center-stack">
        {hasMessages ? (
          <>
            <div className="vlm-hub-timeline-wrap">
              <ChatTimeline />
            </div>
            <div className="vlm-hub-input-wrap vlm-hub-input-wrap--conversation">
              <TranscriptBanner />
              {/* An open question branches off the composer, directly above it —
                  answering belongs where the answer is typed. */}
              <SideAnswerDock />
              <ChatTasksDock />
              <PendingQuestion />
              <PlanDock />
              <ChatInput />
            </div>
          </>
        ) : (
          <div className="vlm-hub-welcome">
            <TypedHeadline project={activeProject && workspaceRoot ? activeProject.name : null} />
            {workspaceRoot && gitStatus && (
              <div className="vlm-hub-status">
                {gitStatus.branch}
                {/* The count is the door (user call 2026-09-14). It used to be
                    a fact here and a chip below saying the same number, and
                    the chip only filled the composer with a prompt — a round
                    trip through the model to look at a diff the app can open
                    itself. */}
                {gitStatus.files.length > 0 && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="vlm-hub-status-link"
                      onClick={openReviewChanges}
                      title={t('review.ariaLabel')}
                    >
                      {t(pluralKey('hubc.uncommitted', gitStatus.files.length), {
                        count: gitStatus.files.length,
                      })}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="vlm-hub-input-wrap">
              <ChatInput />
            </div>

            <SuggestedTasks workspaceRoot={workspaceRoot} />
            {/* The tip travels WITH the question. It used to be the room's
                footer, pinned to the floor of the column — which on a
                maximized window left a hand's width of nothing between the
                composer and it (user screenshot 2026-09-14). Centred with the
                group, the welcome is one object at every window size. */}
            <SlashTipLine />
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

/** Eight points on a ring, fading round it; the ring turns (`vlm-opening-mark`). */
const OPENING_DOTS = 8;
function OpeningMark(): React.ReactElement {
  return (
    <span className="vlm-opening-mark" aria-hidden>
      <svg width="20" height="20" viewBox="0 0 20 20">
        {Array.from({ length: OPENING_DOTS }, (_, i) => {
          const a = (i / OPENING_DOTS) * Math.PI * 2;
          return <circle key={i} cx={10 + 7 * Math.sin(a)} cy={10 - 7 * Math.cos(a)} r={1.4} fill="currentColor" opacity={1 - (i / OPENING_DOTS) * 0.85} />;
        })}
      </svg>
    </span>
  );
}
