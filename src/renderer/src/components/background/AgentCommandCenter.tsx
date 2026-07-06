import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactElement
} from 'react';
import {
  Plus,
  X,
  GitBranch,
  ExternalLink,
  StopCircle,
  GitMerge,  ChevronRight
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useBackground } from '@/stores/background';
import type { BackgroundTaskSummary, BackgroundTaskStatus, ModeId } from '@shared/types';
import { PremiumLock } from '@/components/license/PremiumLock';
import { t } from '@/i18n';

// ── Helpers ──────────────────────────────────────────────────────────────────

function elapsedLabel(task: BackgroundTaskSummary): string {
  const ref = task.endedAt ?? Date.now();
  const start = task.startedAt ?? task.createdAt;
  const ms = ref - start;
  if (ms < 1000) return '<1s';
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ${Math.floor((ms % 60_000) / 1000)}s`;
  return `${Math.floor(ms / 3_600_000)}h`;
}

// ── Status dot ────────────────────────────────────────────────────────────────

function StatusDot({ status }: { status: BackgroundTaskStatus }): ReactElement {
  return (
    <span
      aria-label={status}
      className={cn(
        'vlm-acc-status-dot',
        status === 'pending'   && 'is-pending',
        status === 'running'   && 'is-running',
        status === 'completed' && 'is-completed',
        (status === 'failed' || status === 'aborted') && 'is-failed'
      )}
    />
  );
}

// ── Task card ─────────────────────────────────────────────────────────────────

interface TaskCardProps {
  task: BackgroundTaskSummary;
}

function TaskCard({ task }: TaskCardProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const outputEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll output to bottom when new lines arrive.
  useEffect(() => {
    if (expanded) {
      outputEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [task.recentOutput, expanded]);

  const handleAbort = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      window.api.background.abort(task.id).catch(() => {/* no-op */});
    },
    [task.id]
  );

  const handleMerge = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      window.api.background.merge(task.id).catch(() => {/* no-op */});
    },
    [task.id]
  );

  const handleOpenPr = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (task.prUrl) {
        window.open(task.prUrl, '_blank');
      }
    },
    [task.prUrl]
  );

  const isTerminal = task.status === 'completed' || task.status === 'failed' || task.status === 'aborted';
  const hasOutput = (task.recentOutput?.length ?? 0) > 0;

  return (
    <div className={cn('vlm-acc-card', `is-${task.status}`)}>
      {/* Card header row */}
      <button
        type="button"
        className="vlm-acc-card-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <StatusDot status={task.status} />
        <span className="vlm-acc-card-prompt">{task.prompt}</span>
        <span className="vlm-acc-card-elapsed">{elapsedLabel(task)}</span>
        {hasOutput && (
          <span className="vlm-acc-card-chevron">
            {<ChevronRight className={`h-2.5 w-2.5 transition-transform duration-150 motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`} />}
          </span>
        )}
      </button>

      {/* Chips row */}
      <div className="vlm-acc-card-chips">
        {task.branch && (
          <span className="vlm-acc-branch-chip">
            <GitBranch className="h-2.5 w-2.5 shrink-0" />
            {task.branch}
          </span>
        )}
        <span className="vlm-acc-mode-chip">{task.mode}</span>
      </div>

      {/* Hover actions */}
      <div className="vlm-acc-card-actions">
        {task.status === 'running' && (
          <button
            type="button"
            className="vlm-acc-action-btn is-danger"
            onClick={handleAbort}
            title={t('acc.abort')}
          >
            <StopCircle className="h-3 w-3" />
          </button>
        )}
        {task.status === 'completed' && task.branch && (
          <button
            type="button"
            className="vlm-acc-action-btn"
            onClick={handleMerge}
            title={t('acc.merge')}
          >
            <GitMerge className="h-3 w-3" />
          </button>
        )}
        {task.prUrl && (
          <button
            type="button"
            className="vlm-acc-action-btn"
            onClick={handleOpenPr}
            title={t('acc.openPr')}
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Expanded output */}
      {expanded && hasOutput && (
        <div className="vlm-acc-card-output">
          {(task.recentOutput ?? []).map((line, i) => (
            <div key={i} className="vlm-acc-output-line">{line}</div>
          ))}
          <div ref={outputEndRef} />
        </div>
      )}

      {/* Error message */}
      {isTerminal && task.error && (
        <div className="vlm-acc-card-error">{task.error}</div>
      )}
    </div>
  );
}

// ── Kanban column ─────────────────────────────────────────────────────────────

interface ColumnProps {
  title: string;
  tasks: BackgroundTaskSummary[];
  emptyMessage: string;
}

function KanbanColumn({ title, tasks, emptyMessage }: ColumnProps): ReactElement {
  return (
    <div className="vlm-acc-column">
      <div className="vlm-acc-column-header">
        <span className="vlm-acc-column-title">{title}</span>
        <span className="vlm-acc-count-chip">{tasks.length}</span>
      </div>
      <div className="vlm-acc-column-body">
        {tasks.length === 0 ? (
          <div className="vlm-acc-empty-state">{emptyMessage}</div>
        ) : (
          tasks.map((t) => <TaskCard key={t.id} task={t} />)
        )}
      </div>
    </div>
  );
}

// ── Dispatch modal ────────────────────────────────────────────────────────────

const MODES: ModeId[] = ['agent', 'plan', 'debug', 'multitask', 'ask'];

interface DispatchModalProps {
  onClose: () => void;
  onDispatched: (task: BackgroundTaskSummary) => void;
}

function DispatchModal({ onClose, onDispatched }: DispatchModalProps): ReactElement {
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<ModeId>('agent');
  const [isolate, setIsolate] = useState(true);
  const [autoPr, setAutoPr] = useState(false);
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const handleDispatch = useCallback(async () => {
    if (!prompt.trim()) {
      setError(t('acc.promptRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const task = await window.api.background.dispatch({
        prompt: prompt.trim(),
        mode,
        isolate,
        autoPr,
        branch: branch.trim() || undefined
      });
      onDispatched(task);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('acc.dispatchFailed'));
      setBusy(false);
    }
  }, [prompt, mode, isolate, autoPr, branch, onDispatched, onClose]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') handleDispatch();
    },
    [onClose, handleDispatch]
  );

  return (
    <div className="vlm-acc-modal-backdrop" onKeyDown={handleKeyDown}>
      <div className="vlm-acc-modal" role="dialog" aria-modal>
        <div className="vlm-acc-modal-header">
          <span className="vlm-acc-modal-title">{t('acc.newTask')}</span>
          <button type="button" className="vlm-acc-modal-close" onClick={onClose}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="vlm-acc-modal-body">
          <label className="vlm-acc-field-label">{t('acc.prompt')}</label>
          <textarea
            ref={textareaRef}
            className="vlm-acc-textarea"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('acc.promptPlaceholder')}
            rows={5}
            spellCheck={false}
          />

          <div className="vlm-acc-modal-row">
            <div className="vlm-acc-field">
              <label className="vlm-acc-field-label">{t('agentstab.mode')}</label>
              <select
                className="vlm-acc-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as ModeId)}
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            <div className="vlm-acc-field">
              <label className="vlm-acc-field-label">{t('acc.branch')}</label>
              <input
                type="text"
                className="vlm-acc-input"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder={t('acc.currentBranch')}
                spellCheck={false}
              />
            </div>
          </div>

          <div className="vlm-acc-checkbox-row">
            <label className="vlm-acc-checkbox-label">
              <input
                type="checkbox"
                className="vlm-acc-checkbox"
                checked={isolate}
                onChange={(e) => setIsolate(e.target.checked)}
              />
              {t('acc.isolate')}
            </label>
            <label className="vlm-acc-checkbox-label">
              <input
                type="checkbox"
                className="vlm-acc-checkbox"
                checked={autoPr}
                onChange={(e) => setAutoPr(e.target.checked)}
              />
              {t('acc.autoPr')}
            </label>
          </div>

          {error && <div className="vlm-acc-modal-error">{error}</div>}
        </div>

        <div className="vlm-acc-modal-footer">
          <span className="vlm-acc-modal-hint">{t('acc.dispatchHint')}</span>
          <div className="flex gap-2">
            <button type="button" className="vlm-acc-btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-cta vlm-acc-dispatch-btn"
              onClick={handleDispatch}
              disabled={busy || !prompt.trim()}
            >
              {busy ? t('acc.dispatching') : t('acc.dispatch')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── AgentCommandCenter ────────────────────────────────────────────────────────

export function AgentCommandCenter(): ReactElement {
  const tasks = useBackground((s) => s.tasks);
  const setTasks = useBackground((s) => s.setTasks);
  const [showModal, setShowModal] = useState(false);

  // Live elapsed timer — re-render every 5s so elapsed labels stay fresh.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);

  const pending   = tasks.filter((t) => t.status === 'pending');
  const running   = tasks.filter((t) => t.status === 'running');
  const done      = tasks.filter((t) => t.status === 'completed' || t.status === 'failed' || t.status === 'aborted');

  const runningCount = running.length;

  const handleDispatched = useCallback(
    (task: BackgroundTaskSummary) => {
      const current = useBackground.getState().tasks;
      if (!current.some((t) => t.id === task.id)) {
        setTasks([...current, task]);
      }
    },
    [setTasks]
  );

  return (
    <div className="vlm-acc-pane flex h-full flex-col overflow-hidden bg-bg-surface">
      {/* Pane header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border-faint px-3 py-2">
        <span className="vlm-mono-caps flex-1 text-[10px] text-text-muted">
          {t('acc.agents')}
          {runningCount > 0 && (
            <span className="ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded bg-warning/20 px-1 text-[9px] text-warning">
              {runningCount}
            </span>
          )}
        </span>
        <PremiumLock entitlement="background-agents" fallbackLabel={t('acc.newPro')}>
          <button
            type="button"
            className="vlm-acc-new-btn"
            onClick={() => setShowModal(true)}
            title={t('acc.dispatchNew')}
          >
            <Plus className="h-3 w-3" />
            {t('acc.new')}
          </button>
        </PremiumLock>
      </div>

      {/* Kanban board — horizontal 3-column scroll */}
      <div className="vlm-acc-board flex min-h-0 flex-1 gap-px overflow-x-auto overflow-y-hidden">
        <KanbanColumn title={t('acc.pending')} tasks={pending} emptyMessage={t('acc.noPending')} />
        <KanbanColumn title={t('acc.running')} tasks={running} emptyMessage={t('acc.noRunning')} />
        <KanbanColumn title={t('acc.done')} tasks={done} emptyMessage={t('acc.noDone')} />
      </div>

      {/* Dispatch modal */}
      {showModal && (
        <DispatchModal
          onClose={() => setShowModal(false)}
          onDispatched={handleDispatched}
        />
      )}
    </div>
  );
}
