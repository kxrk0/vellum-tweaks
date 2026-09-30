import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ChevronRight, Moon, RefreshCw, Settings2 } from 'lucide-react';
import type { SentinelDismissReason, SentinelProposal, SentinelProposalEdit, SentinelSignal, SentinelSource, SentinelView } from '@shared/types';
import { useChat } from '@/stores/chat';
import { useBackground } from '@/stores/background';
import { useGitConnection } from '@/stores/git-connection';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { formatLastRun } from '@/lib/automation-wording';
import { useLocaleStore, useT, type TranslationKey } from '@/i18n';
import { taskDotColor } from './TasksSection';
import { confirm } from '@/components/ConfirmDialog';
import { heldSentence } from '@/lib/sentinel-held';

/**
 * SentinelSection — the repository sentinel in the sidebar: the goal in one
 * line, when it last looked, and what it proposes, each with one yes and one
 * no. It speaks in outcomes ("merged into your project"), not in git's
 * vocabulary, because the person this is for may not know what a worktree is
 * and should not have to.
 *
 * A proposal it started becomes an ordinary task — its row opens the same
 * log or diff the Tasks section opens. Settled ones stay for a little while
 * as a record of what it did; the rest of its memory is in main.
 *
 * Only inside a git repository, like the rest of the fleet.
 */

const SOURCE_KEY: Record<SentinelSource, TranslationKey> = {
  goal: 'sentinel.sourceGoal',
  issue: 'sentinel.sourceIssue',
  checks: 'sentinel.sourceChecks',
  marker: 'sentinel.sourceMarker',
};
const DISMISS_KEY: Record<SentinelDismissReason, TranslationKey> = {
  'not-needed': 'sentinel.dismissNotNeeded',
  wrong: 'sentinel.dismissWrong',
  later: 'sentinel.dismissLater',
};
const UNAVAILABLE_KEY: Record<SentinelSignal, TranslationKey> = {
  commits: 'sentinel.sourceCommits',
  issues: 'sentinel.sourceIssue',
  checks: 'sentinel.sourceChecks',
  markers: 'sentinel.sourceMarker',
};
/** Past two runners the row is buttons, not a sentence; the rest are one click into Settings away. */
const MAX_RUNNER_BUTTONS = 2;
/** Settled proposals the section keeps showing; the overlay holds no more. */
const SETTLED_SHOWN = 3;
const CLOCK_MS = 30_000;

/**
 * One waiting proposal: what, why, and one yes and one no — the no asks why,
 * because the reason is what the sentinel learns from. Shared with a
 * runner's sentinel (`RunnerSentinel`), which acts on another machine.
 */
export function SentinelProposalItem({
  proposal: p,
  busy,
  onStart,
  onDismiss,
  runners = [],
  onSend,
}: {
  proposal: SentinelProposal;
  busy: boolean;
  onStart: (edit?: SentinelProposalEdit) => void;
  onDismiss: (reason: SentinelDismissReason) => void;
  /** Runners it could be started on instead; absent where there are none. */
  runners?: readonly string[];
  onSend?: (runner: string, edit?: SentinelProposalEdit) => void;
}): ReactElement {
  const tt = useT();
  const ids = useId();
  const [asking, setAsking] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [brief, setBrief] = useState(p.brief);
  const [doneText, setDoneText] = useState(p.done.join('\n'));
  const done = doneText.split('\n').map((d) => d.trim()).filter(Boolean);
  const changed = editing && (brief.trim() !== p.brief || done.join('\n') !== p.done.join('\n'));
  return (
    <div className="vlm-sentinel-item">
      <button type="button" className="vlm-sentinel-title vlm-sentinel-toggle" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
        {p.title}
      </button>
      {p.reason && <p className="vlm-sentinel-reason">{p.reason}</p>}
      {heldSentence(p, tt) && <p className="vlm-sentinel-reason is-held">{heldSentence(p, tt)}</p>}
      {expanded && !editing && (
        <div className="vlm-sentinel-detail">
          <p className="vlm-sentinel-brief">{p.brief}</p>
          {p.done.length > 0 && (
            <>
              <p className="vlm-sentinel-note">{tt('sentinel.doneLabel')}</p>
              <ul className="vlm-sentinel-done">
                {p.done.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </>
          )}
          <span className="vlm-sentinel-actions">
            <button type="button" className="vlm-sentinel-link" onClick={() => setEditing(true)}>
              {tt('sentinel.edit')}
            </button>
            <button
              type="button"
              className="vlm-sentinel-link"
              title={tt('sentinel.talkHint')}
              onClick={() => window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: talkItOver(p, tt) } }))}
            >
              {tt('sentinel.talk')}
            </button>
          </span>
        </div>
      )}
      {expanded && editing && (
        <div className="vlm-sentinel-detail">
          <label className="vlm-sentinel-note" htmlFor={`${ids}-brief`}>
            {tt('sentinel.briefLabel')}
          </label>
          <textarea id={`${ids}-brief`} className="vlm-auto-input vlm-sentinel-edit" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} />
          <label className="vlm-sentinel-note" htmlFor={`${ids}-done`}>
            {tt('sentinel.doneLabel')}
          </label>
          <textarea id={`${ids}-done`} className="vlm-auto-input vlm-sentinel-edit is-mono" rows={2} value={doneText} onChange={(e) => setDoneText(e.target.value)} />
        </div>
      )}
      {asking ? (
        <div className="vlm-sentinel-actions" role="group" aria-label={tt('sentinel.dismissWhy')}>
          {(Object.keys(DISMISS_KEY) as SentinelDismissReason[]).map((reason) => (
            <button
              key={reason}
              type="button"
              className="vlm-sentinel-btn"
              onClick={() => {
                setAsking(false);
                onDismiss(reason);
              }}
            >
              {tt(DISMISS_KEY[reason])}
            </button>
          ))}
        </div>
      ) : (
        <div className="vlm-sentinel-actions">
          <button
            type="button"
            className="vlm-sentinel-btn is-primary"
            disabled={busy}
            onClick={() => onStart(changed ? { brief: brief.trim(), done } : undefined)}
          >
            {changed ? tt('sentinel.startEdited') : tt('sentinel.start')}
          </button>
          {/* An issue or a pull request is read where the task starts, so those stay here. */}
          {onSend &&
            !p.ref &&
            runners.slice(0, MAX_RUNNER_BUTTONS).map((runner) => (
              <button
                key={runner}
                type="button"
                className="vlm-sentinel-btn"
                disabled={busy}
                title={tt('sentinel.startOnHint', { runner })}
                onClick={() => onSend(runner, changed ? { brief: brief.trim(), done } : undefined)}
              >
                {tt('sentinel.startOn', { runner })}
              </button>
            ))}
          <button type="button" className="vlm-sentinel-btn" onClick={() => setAsking(true)}>
            {tt('sentinel.dismiss')}
          </button>
        </div>
      )}
    </div>
  );
}

type Tt = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/**
 * A proposal handed to the chat as a question, not an order: the user is not
 * sure it is right, so the model is asked to weigh it before anything runs.
 * The proposal stays open — talking about it is neither a yes nor a no.
 */
export function talkItOver(p: SentinelProposal, tt: Tt): string {
  const done = p.done.length ? `\n\n${tt('sentinel.doneLabel')}\n${p.done.map((d) => `- ${d}`).join('\n')}` : '';
  return `${tt('sentinel.talkPrompt')}\n\n${p.title}\n${p.brief}${done}`;
}

/** When it last looked and how that went — the line under the goal, here and for a runner. */
export function sentinelStatus(view: SentinelView, now: number, locale: string, tt: Tt): string {
  if (view.patrolling) return tt('sentinel.looking');
  if (!view.config?.enabled) return tt('sentinel.paused');
  if (view.restingUntil) return tt('sentinel.resting', { until: new Date(view.restingUntil).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });
  if (view.waitingOn) return tt(view.waitingOn === 'chat' ? 'sentinel.waitingChat' : 'sentinel.waitingChanges');
  const last = view.lastPatrol;
  if (!last) return tt('sentinel.firstLook');
  const ago = formatLastRun(last.at, now, locale);
  const head =
    last.result === 'failed'
      ? tt('sentinel.lookFailed', { ago, detail: last.detail })
      : last.result === 'waiting'
        ? tt('sentinel.lookWaiting', { ago })
        : tt('sentinel.lastLook', { ago });
  // A sentence that ends in a full stop is not followed by a middle dot.
  return last.unavailable.length ? `${head.replace(/[.。]$/, '')} · ${tt('sentinel.unavailable', { what: last.unavailable.map((u) => tt(UNAVAILABLE_KEY[u])).join(', ') })}` : head;
}

/** Its week in one line, or null for a week in which it did nothing. An older runner sends no week. */
export function weekLine(view: SentinelView, tt: Tt): string | null {
  const w = view.week;
  if (!w || w.proposed + w.started + w.landed + (w.asked ?? 0) === 0) return null;
  return tt('sentinel.week', { ...w, asked: w.asked ?? 0 });
}

/** A proposal's state in one word or two, as the section and the history say it. */
export function proposalWord(p: SentinelProposal, tt: (key: TranslationKey) => string): string {
  if (p.state === 'open') return tt('sentinel.stateOpen');
  if (p.state === 'dismissed') return tt('sentinel.outcomeDismissed');
  if (!p.outcome) return tt('sentinel.working');
  return tt(
    {
      landed: 'sentinel.outcomeLanded',
      published: 'sentinel.outcomePublished',
      discarded: 'sentinel.outcomeDiscarded',
      undone: 'sentinel.outcomeUndone',
      failed: 'sentinel.outcomeFailed',
      sent: 'sentinel.outcomeSent',
    }[p.outcome] as TranslationKey
  );
}

const openSettings = (): void => {
  window.dispatchEvent(new CustomEvent('vlm:open-sentinel'));
};

export function SentinelSection(): ReactElement | null {
  const tt = useT();
  const locale = useLocaleStore((s) => s.locale);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const isRepo = useGitConnection((s) => s.loaded && (s.connection?.isRepo ?? false));
  const tasks = useBackground((s) => s.tasks);
  const [view, setView] = useState<SentinelView | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [runners, setRunners] = useState<string[]>([]);
  useEffect(() => {
    window.api.remote
      .list()
      .then((list) => setRunners(list.map((r) => r.name)))
      .catch(() => setRunners([]));
  }, []);

  useEffect(() => {
    if (!workspaceRoot || !isRepo) {
      setView(null);
      return;
    }
    let live = true;
    window.api.sentinel
      .get()
      .then((v) => {
        if (live) setView(v);
      })
      .catch((err: unknown) => toast.error(unwrapIpcError(err)));
    const off = window.api.sentinel.onChanged((v) => setView(v));
    return () => {
      live = false;
      off();
    };
  }, [workspaceRoot, isRepo]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(id);
  }, []);

  // Needs you and a clicked notification point here.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const show = (): void => {
      setCollapsed(false);
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    window.addEventListener('vlm:show-sentinel', show);
    return () => window.removeEventListener('vlm:show-sentinel', show);
  }, []);

  const act = useCallback(async (key: string, fn: () => Promise<SentinelView>): Promise<void> => {
    setBusy(key);
    try {
      setView(await fn());
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  }, []);

  if (!view?.root) return null;
  const { config } = view;

  const statusLine = (): string => sentinelStatus(view, now, locale, tt);

  const open = view.proposals.filter((p) => p.state === 'open');
  const started = view.proposals.filter((p) => p.state === 'started' && !p.outcome);
  const settled = view.proposals.filter((p) => p.state === 'dismissed' || p.outcome).slice(0, SETTLED_SHOWN);

  const startedLine = (p: SentinelProposal): { text: string; status: 'running' | 'completed' | 'failed' } => {
    const t = tasks.find((x) => x.id === p.taskId);
    if (!t || t.status === 'pending' || t.status === 'running') return { text: tt('sentinel.working'), status: 'running' };
    if (t.status === 'failed' || t.status === 'aborted') return { text: tt('sentinel.outcomeFailed'), status: 'failed' };
    return { text: heldSentence(p, tt) ?? tt('sentinel.readyForYou'), status: 'completed' };
  };

  const openTask = (p: SentinelProposal): void => {
    const t = tasks.find((x) => x.id === p.taskId);
    if (!t) return;
    const event = t.status === 'completed' ? 'vellum:open-task-diff' : 'vellum:open-task-log';
    window.dispatchEvent(new CustomEvent(event, { detail: { taskId: t.id } }));
  };

  // A landing taken back by new commits; the confirm says what it does to the project.
  const undo = async (p: SentinelProposal): Promise<void> => {
    if (!p.taskId) return;
    const ok = await confirm({ title: tt('sentinel.undoTitle', { title: p.title }), body: tt('sentinel.undoBody'), confirmLabel: tt('sentinel.undo') });
    if (!ok) return;
    setBusy(p.id);
    try {
      await window.api.background.undoMerge(p.taskId);
      toast.success(tt('sentinel.undoDone'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  const settledWord = (p: SentinelProposal): string => proposalWord(p, tt);

  return (
    <section ref={sectionRef} className="vlm-hub-section vlm-sentinel">
      <div className="group/sentinel-head relative">
        <button
          type="button"
          className="vlm-hub-section-header vlm-hub-section-toggle"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span className="vlm-hub-section-label">{tt('sentinel.title')}</span>
          <ChevronRight className={`vlm-hub-section-caret ${collapsed ? '' : 'rotate-90'}`} strokeWidth={2} />
        </button>
        {/* Beside the other two head actions rather than inside the status
            sentence, where it read as part of "last looked 12 minutes ago". */}
        {config?.enabled && !view.restingUntil && (
          <button
            type="button"
            className="vlm-tasks-tidy is-third"
            onClick={() => void act('rest', () => window.api.sentinel.rest(true))}
            title={tt('sentinel.rest')}
            aria-label={tt('sentinel.rest')}
          >
            <Moon size={11} aria-hidden />
          </button>
        )}
        {config && (
          <button
            type="button"
            className="vlm-tasks-tidy is-second"
            onClick={() => void act('patrol', () => window.api.sentinel.patrolNow())}
            disabled={view.patrolling}
            title={tt('sentinel.lookNow')}
            aria-label={tt('sentinel.lookNow')}
          >
            <RefreshCw size={11} className={view.patrolling ? 'animate-spin' : ''} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="vlm-tasks-tidy"
          onClick={openSettings}
          title={tt('sentinel.settings')}
          aria-label={tt('sentinel.settings')}
        >
          <Settings2 size={11} aria-hidden />
        </button>
      </div>

      {!collapsed && (
        <div className="vlm-sentinel-body">
          {!config ? (
            <>
              <p className="vlm-sentinel-note">{tt('sentinel.emptyBody')}</p>
              <button type="button" className="vlm-sentinel-link" onClick={openSettings}>
                {tt('sentinel.setGoal')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="vlm-sentinel-goal" onClick={openSettings} title={config.goal}>
                {config.goal}
              </button>
              {view.progress && <p className="vlm-sentinel-progress">{view.progress.text}</p>}
              <p className="vlm-sentinel-note" aria-live="polite">
                {statusLine()}
                {view.restingUntil && (
                  <>
                    {' '}
                    <button type="button" className="vlm-sentinel-link" onClick={() => void act('rest', () => window.api.sentinel.rest(false))}>
                      {tt('sentinel.wake')}
                    </button>
                  </>
                )}
              </p>
              {weekLine(view, tt) && <p className="vlm-sentinel-note">{weekLine(view, tt)}</p>}

              {open.map((p) => (
                <SentinelProposalItem
                  key={p.id}
                  proposal={p}
                  busy={busy === p.id}
                  onStart={(edit) => void act(p.id, () => window.api.sentinel.start(p.id, edit))}
                  onDismiss={(reason) => void act(p.id, () => window.api.sentinel.dismiss(p.id, reason))}
                  runners={runners}
                  onSend={(runner, edit) => void act(p.id, () => window.api.sentinel.send(p.id, runner, edit))}
                />
              ))}

              {started.map((p) => {
                const line = startedLine(p);
                return (
                  <button key={p.id} type="button" className="vlm-sentinel-run" onClick={() => openTask(p)}>
                    <span
                      aria-hidden
                      className={`vlm-sentinel-dot${line.status === 'running' ? ' animate-pulse' : ''}`}
                      style={{ background: taskDotColor(line.status) }}
                    />
                    <span className="block min-w-0">
                      <span className="vlm-sentinel-title">{p.title}</span>
                      <span className="vlm-sentinel-reason">{line.text}</span>
                    </span>
                  </button>
                );
              })}

              {settled.map((p) => {
                const undoable = p.outcome === 'landed' && tasks.some((t) => t.id === p.taskId && t.undoable);
                return (
                  <p key={p.id} className="vlm-sentinel-past" title={p.title}>
                    <span className="truncate">{p.title}</span>
                    <span className="vlm-sentinel-past-word">{settledWord(p)}</span>
                    {undoable && (
                      <button type="button" className="vlm-sentinel-link" disabled={busy === p.id} onClick={() => void undo(p)}>
                        {tt('sentinel.undo')}
                      </button>
                    )}
                  </p>
                );
              })}

              {view.muted.length > 0 && (
                <p className="vlm-sentinel-note">
                  {tt('sentinel.muted', { sources: view.muted.map((s) => tt(SOURCE_KEY[s])).join(', ') })}{' '}
                  {view.muted.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="vlm-sentinel-link"
                      onClick={() => void act(`unmute-${s}`, () => window.api.sentinel.unmute(s))}
                    >
                      {tt('sentinel.unmute', { source: tt(SOURCE_KEY[s]) })}
                    </button>
                  ))}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
