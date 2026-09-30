import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, BookMarked, CircleCheck, Columns3, GitMerge, GitPullRequest, KeyRound, ListTree, MessageCircleQuestion, Radar, SearchX, X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { useAttention } from '@/stores/attention';
import { useRemoteFleet } from '@/stores/remote-fleet';
import { useGitConnection } from '@/stores/git-connection';
import { attentionItems, type AttentionItem } from '@/lib/attention';
import { heldSentence } from '@/lib/sentinel-held';
import type { IndexStatus, PendingLessons, SentinelView } from '@shared/types';
import { pluralKey, useT } from '@/i18n';
import type { TranslationKey } from '@/i18n/en';
import { openSession } from './ProjectsSection';

/**
 * "Needs you" — the one place that answers what is waiting on the user
 * across every chat and fleet task: a chat stopped on a question, a task
 * whose checks failed, attempts to choose between, work to review, results
 * nobody has read. One row each, one action each; the row goes when the
 * thing stops waiting. Renders nothing when nothing waits.
 */

/** Dismissals are this viewer's own, and a convenience: losing them only
 *  brings a row back. */
const DISMISSED_KEY = 'vlm-attention-dismissed';
/** Keys of things long gone are not worth keeping forever. */
const MAX_DISMISSED = 200;

function loadDismissed(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveDismissed(keys: Set<string>): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...keys].slice(-MAX_DISMISSED)));
  } catch {
    // Storage refused (private window, quota): the dismissal lasts this session.
  }
}

const ACTION: Record<AttentionItem['kind'], TranslationKey> = {
  question: 'attention.answer',
  'session-failed': 'attention.open',
  'session-finished': 'attention.open',
  'task-failed': 'attention.openLog',
  'task-check-failed': 'attention.review',
  'task-unmet': 'attention.review',
  'task-conflicts': 'attention.review',
  'task-ready': 'attention.review',
  attempts: 'attention.compare',
  'plan-ready': 'attention.merge',
  lessons: 'attention.review',
  'remote-failed': 'attention.review',
  'remote-ready': 'attention.review',
  'remote-attempts': 'attention.compare',
  sentinel: 'attention.review',
  'remote-sentinel': 'attention.review',
  'github-signed-out': 'attention.signIn',
  'index-refused': 'attention.openSettings',
};

function Icon({ kind }: { kind: AttentionItem['kind'] }) {
  const props = { size: 12, strokeWidth: 2, 'aria-hidden': true as const };
  switch (kind) {
    case 'question':
      return <MessageCircleQuestion {...props} />;
    case 'session-failed':
    case 'task-failed':
    case 'task-check-failed':
    case 'task-unmet':
    case 'task-conflicts':
    case 'remote-failed':
      return <AlertCircle {...props} className="text-[var(--danger)]" />;
    case 'remote-ready':
      return <GitPullRequest {...props} />;
    case 'attempts':
    case 'remote-attempts':
      return <Columns3 {...props} />;
    case 'plan-ready':
      return <ListTree {...props} />;
    case 'lessons':
      return <BookMarked {...props} />;
    case 'sentinel':
    case 'remote-sentinel':
      return <Radar {...props} />;
    case 'github-signed-out':
      return <KeyRound {...props} className="text-[var(--warning)]" />;
    case 'index-refused':
      return <SearchX {...props} className="text-[var(--warning)]" />;
    case 'task-ready':
      return <GitMerge {...props} />;
    default:
      return <CircleCheck {...props} />;
  }
}

export function AttentionSection() {
  const tt = useT();
  const tasks = useBackground((s) => s.tasks);
  const outcomes = useAttention((s) => s.outcomes);
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const remoteFleets = useRemoteFleet((s) => s.fleets);
  const remoteSentinels = useRemoteFleet((s) => s.sentinels);
  const connection = useGitConnection((s) => (s.loaded ? s.connection : null));
  const [dismissed, setDismissed] = useState(loadDismissed);
  const [lessons, setLessons] = useState<PendingLessons[]>([]);
  const [sentinel, setSentinel] = useState<SentinelView | null>(null);
  const [index, setIndex] = useState<IndexStatus | null>(null);
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  // The index is main's; re-read at the end of every pass and on every error it reports.
  useEffect(() => {
    const read = (): void => {
      window.api.index
        .getStatus()
        .then(setIndex)
        .catch((err: unknown) => console.warn('[attention] index status could not be read:', err));
    };
    read();
    const offError = window.api.index.onError(read);
    const offProgress = window.api.index.onProgress((p) => {
      if (p.state !== 'running') read();
    });
    return () => {
      offError();
      offProgress();
    };
  }, [workspaceRoot]);

  // Lessons are main's (a model call per landed task); re-read when it says so.
  useEffect(() => {
    const read = (): void => {
      window.api.brain
        .pendingLessons()
        .then(setLessons)
        .catch((err: unknown) => console.warn('[attention] pending lessons could not be read:', err));
    };
    read();
    return window.api.brain.onLessonsChanged(read);
  }, []);

  // The sentinel's proposals are main's too, and follow the bound folder.
  useEffect(() => {
    if (!workspaceRoot) {
      setSentinel(null);
      return;
    }
    window.api.sentinel
      .get()
      .then(setSentinel)
      .catch((err: unknown) => console.warn('[attention] sentinel could not be read:', err));
    return window.api.sentinel.onChanged(setSentinel);
  }, [workspaceRoot]);

  const items = useMemo(
    () => attentionItems({ tasks, outcomes, sessions, activeChatId, dismissed, lessons, remoteFleets, sentinel, remoteSentinels, connection, index }),
    [tasks, outcomes, sessions, activeChatId, dismissed, lessons, remoteFleets, sentinel, remoteSentinels, connection, index]
  );

  const act = useCallback((item: AttentionItem): void => {
    switch (item.kind) {
      case 'question':
      case 'session-failed':
      case 'session-finished':
        void openSession(item.chatId, useChat.getState().loadTurns, useChatSessions.getState().setActiveChatId);
        return;
      case 'attempts':
        window.dispatchEvent(new CustomEvent('vellum:open-attempts', { detail: { group: item.group } }));
        return;
      case 'plan-ready':
        window.dispatchEvent(new CustomEvent('vlm:open-task-plan', { detail: { planId: item.planId } }));
        return;
      case 'lessons':
        window.dispatchEvent(new CustomEvent('vlm:open-lessons', { detail: { taskId: item.taskId } }));
        return;
      case 'sentinel':
        window.dispatchEvent(new CustomEvent('vlm:show-sentinel'));
        return;
      case 'remote-sentinel':
        window.dispatchEvent(new CustomEvent('vlm:show-runner-sentinel', { detail: { runner: item.runner } }));
        return;
      case 'github-signed-out':
        window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'git' } }));
        return;
      case 'index-refused':
        window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'general' } }));
        return;
      case 'task-failed':
        window.dispatchEvent(new CustomEvent('vellum:open-task-log', { detail: { taskId: item.taskId } }));
        return;
      case 'remote-attempts':
        window.dispatchEvent(new CustomEvent('vellum:open-remote-attempts', { detail: { runner: item.runner, group: item.group } }));
        return;
      case 'remote-failed':
      case 'remote-ready':
        window.dispatchEvent(new CustomEvent('vellum:open-remote-task', { detail: { runner: item.runner, taskId: item.taskId } }));
        return;
      default:
        window.dispatchEvent(new CustomEvent('vellum:open-task-diff', { detail: { taskId: item.taskId } }));
    }
  }, []);

  const dismiss = useCallback((item: AttentionItem): void => {
    // Dismissing a proposal drops it in main, where it is kept.
    if (item.kind === 'lessons') {
      void window.api.brain.acceptLessons(item.taskId, []).catch((err: unknown) => console.warn('[attention] lessons not dropped:', err));
      return;
    }
    if ('chatId' in item) {
      useAttention.getState().forget(item.chatId);
      return;
    }
    setDismissed((prev) => {
      const next = new Set(prev).add(item.key);
      saveDismissed(next);
      return next;
    });
  }, []);

  if (items.length === 0) return null;

  const sentence = (item: AttentionItem): string => {
    switch (item.kind) {
      case 'question':
        return item.detail || tt('attention.asked');
      case 'session-failed':
      case 'task-failed':
      case 'remote-failed':
        return item.detail || tt('attention.failed');
      case 'remote-ready':
        return item.failing > 0
          ? tt('attention.unmet', { failing: item.failing, total: item.total })
          : tt('attention.remoteReady', { runner: item.runner });
      case 'task-check-failed':
        return tt('attention.checksFail');
      case 'task-unmet':
        return tt('attention.unmet', { failing: item.failing, total: item.total });
      case 'task-conflicts':
        return tt(pluralKey('attention.conflicts', item.count), { base: item.base, count: item.count });
      case 'attempts':
      case 'remote-attempts':
        return tt('attention.choose', { count: item.count });
      case 'plan-ready':
        return tt('attention.planReady', { count: item.count });
      case 'lessons':
        return tt('attention.lessons', { count: item.count });
      case 'sentinel':
        return tt('attention.sentinel', { count: item.count });
      case 'remote-sentinel':
        return tt('attention.remoteSentinel', { count: item.count, runner: item.runner });
      case 'github-signed-out':
        return tt('attention.githubSignedOut');
      case 'index-refused':
        return tt('attention.indexRefused', { name: item.title });
      case 'task-ready':
        if (item.held) return heldSentence(item.held, tt) ?? tt('attention.readyMerge');
        return item.pullRequest !== undefined ? tt('attention.readyPush', { n: item.pullRequest }) : tt('attention.readyMerge');
      default:
        return tt('attention.finished');
    }
  };

  return (
    <section className="vlm-hub-section vlm-attention" aria-labelledby="vlm-attention-label">
      <div className="vlm-hub-section-header">
        <span id="vlm-attention-label" className="vlm-hub-section-label">
          {tt('attention.title')}
        </span>
        <span className="vlm-attention-count">{items.length}</span>
      </div>
      <ul className="flex flex-col px-1">
        {items.map((item) => (
          <li key={item.key} className="group/attn vlm-attention-row">
            <button type="button" className="vlm-attention-main" onClick={() => act(item)}>
              <span className="vlm-attention-icon">
                <Icon kind={item.kind} />
              </span>
              <span className="min-w-0 flex-1">
                {/* The embedder's name alone does not say what broke; the row leads with what the user loses. */}
                <span className="vlm-attention-title">{item.kind === 'index-refused' ? tt('attention.indexTitle') : item.title}</span>
                <span className="vlm-attention-sentence">{sentence(item)}</span>
              </span>
              <span className="vlm-attention-action">{tt(ACTION[item.kind])}</span>
            </button>
            <button
              type="button"
              className="vlm-attention-dismiss"
              onClick={() => dismiss(item)}
              aria-label={tt('attention.dismiss')}
              title={tt('attention.dismiss')}
            >
              <X size={11} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
