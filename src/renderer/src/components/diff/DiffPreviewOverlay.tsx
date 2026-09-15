import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { FilePath } from '@/components/FilePath';
import { X, FileDiff, Pencil, Check, GitFork, ShieldCheck, Loader2, AlertTriangle, AlertCircle, Info, FileCode, RefreshCw, Layers } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDiff } from '@/stores/diff';
import { useChatSessions } from '@/stores/chat-sessions';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { usePermissions } from '@/stores/permissions';
import { UnifiedDiffView } from './UnifiedDiffView';
import { computeLineDiff } from '@/lib/line-diff';
import { splitHunks, composeSelected, rejectionSummary } from '@/lib/diff-hunks';
import type { VerifyConfig, VerifyResult, VerifyStage, VerifyStatus, ArchRuleViolation, ArchRuleKind } from '@shared/types';
import type { DiffRequestPayload, DependencyGraph } from '@shared/types';
import { useT } from '@/i18n';

/* ------------------------------------------------------------------ */
/* Path segment renderer — folder parts dim, basename bright           */
/* ------------------------------------------------------------------ */

function PathDisplay({ path }: { path: string }) {
  const normalized = path.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash === -1) {
    return (
      <span className="font-mono text-[12px] leading-none tracking-[-0.01em] text-[var(--text-secondary)]">
        {normalized}
      </span>
    );
  }
  const dir  = normalized.slice(0, lastSlash + 1);
  const base = normalized.slice(lastSlash + 1);
  return (
    <span className="font-mono text-[12px] leading-none tracking-[-0.01em]" title={normalized}>
      <span className="text-[var(--text-muted)]">{dir}</span>
      <span className="text-[var(--text-secondary)] font-medium">{base}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Source chat line — whose diff is this?                               */
/* ------------------------------------------------------------------ */

/**
 * With parallel sessions a BACKGROUND turn can raise this overlay while the
 * user reads a different conversation. Name the requesting chat so the
 * decision is made in the right context; quiet when it's the active chat.
 */
function SourceChatLine({ sourceChatId }: { sourceChatId?: string }) {
  const tt = useT();
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const title = useChatSessions((s) =>
    sourceChatId ? s.sessions.find((sess) => sess.id === sourceChatId)?.title : undefined
  );
  if (!sourceChatId || sourceChatId === activeChatId) return null;
  return (
    <p className="truncate font-mono text-[11px] leading-snug text-[var(--warning)]">
      {tt('diff.fromBackgroundChat', { title: title || sourceChatId.slice(0, 8) })}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Kind chip                                                            */
/* ------------------------------------------------------------------ */

const KIND_CONFIG = {
  create:    { label: 'CREATE',    cls: 'vlm-diff-kind-chip is-create'    },
  overwrite: { label: 'OVERWRITE', cls: 'vlm-diff-kind-chip is-overwrite' },
  patch:     { label: 'PATCH',     cls: 'vlm-diff-kind-chip is-patch'     }
} satisfies Record<DiffRequestPayload['kind'], { label: string; cls: string }>;

/* ------------------------------------------------------------------ */
/* Change Impact helpers                                                */
/* ------------------------------------------------------------------ */

const IMPACT_LIMIT = 20;

function computeDependents(relPath: string, graph: DependencyGraph): string[] {
  const visited = new Set<string>();
  const queue = [relPath];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const edge of graph.edges) {
      if (edge.to === curr && !visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push(edge.from);
      }
    }
  }
  return [...visited];
}

function relFromAbs(absOrRel: string, workspaceRoot: string): string {
  const norm = absOrRel.replace(/\\/g, '/');
  const rootNorm = workspaceRoot.replace(/\\/g, '/').replace(/\/?$/, '/');
  return norm.startsWith(rootNorm) ? norm.slice(rootNorm.length) : norm;
}

/* ------------------------------------------------------------------ */
/* ChangeImpactPanel                                                    */
/* ------------------------------------------------------------------ */

interface ChangeImpactPanelProps {
  changedPath: string;
}

function ChangeImpactPanel({ changedPath }: ChangeImpactPanelProps) {
  const [graph, setGraph] = useState<DependencyGraph | null>(null);

  useEffect(() => {
    window.api.graph.get().then(setGraph).catch(() => null);
    const unsub = window.api.graph.onUpdated((g) => setGraph(g));
    return unsub;
  }, []);

  if (!graph) return null;

  const rel = relFromAbs(changedPath, graph.workspaceRoot);
  const dependents = computeDependents(rel, graph);
  if (dependents.length === 0) return null;

  const visible = dependents.slice(0, IMPACT_LIMIT);
  const overflow = dependents.length - visible.length;

  return (
    <div className="vlm-diff-impact-panel flex shrink-0 flex-col border-l border-[var(--border-faint)]" style={{ width: 264 }}>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-faint)] px-3 py-2.5">
        <GitFork size={11} className="text-[var(--text-muted)] shrink-0" />
        <span className="vlm-mono-caps text-[9px]">Affected</span>
        <span className="ml-auto rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-tertiary)] tabular-nums">
          {dependents.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5">
        {visible.map((dep) => {
          return (
            <div
              key={dep}
              title={dep}
              className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left"
            >
              <FilePath path={dep} className="min-w-0 flex-1 font-mono text-[11px] text-[var(--text-secondary)]" />
            </div>
          );
        })}
        {overflow > 0 && (
          <div className="px-1.5 py-1 font-mono text-[10.5px] text-[var(--text-muted)]">
            +{overflow} more
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* VerifyStrip                                                          */
/* ------------------------------------------------------------------ */

const STAGE_LABELS: Record<VerifyStage, string> = {
  typecheck: 'TSC',
  lint: 'LINT',
  tests: 'TEST',
  custom: 'CUSTOM'
};

function statusClass(status: VerifyStatus): string {
  if (status === 'pass')    return 'is-pass';
  if (status === 'fail')    return 'is-fail';
  if (status === 'error')   return 'is-error';
  if (status === 'running') return 'is-running';
  return '';
}

interface VerifyStripProps {
  results: VerifyResult[];
  isRunning: boolean;
}

function VerifyStrip({ results, isRunning }: VerifyStripProps) {
  const tt = useT();
  if (results.length === 0 && !isRunning) return null;
  return (
    <div className="vlm-verify-strip">
      <ShieldCheck size={11} className="shrink-0 text-[var(--text-muted)]" />
      <span className="vlm-mono-caps text-[9px] mr-1">{tt('diff.verify')}</span>
      {results.map((r) => (
        <span key={r.stage} className={cn('vlm-verify-stage', statusClass(r.status))}>
          {r.status === 'running' && <Loader2 size={9} className="animate-spin" />}
          {STAGE_LABELS[r.stage]}
          {r.status === 'fail' && r.errorCount != null && r.errorCount > 0 && (
            <span className="ml-0.5 opacity-80">({r.errorCount})</span>
          )}
        </span>
      ))}
      {isRunning && results.length === 0 && (
        <span className="vlm-verify-stage is-running">
          <Loader2 size={9} className="animate-spin" />
          {tt('diff.running')}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* BypassModal                                                          */
/* ------------------------------------------------------------------ */

interface BypassModalProps {
  onConfirm: () => void;
  onCancel: () => void;
}

function BypassModal({ onConfirm, onCancel }: BypassModalProps) {
  const tt = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      if (e.key === 'Enter')  { e.preventDefault(); onConfirm(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onConfirm, onCancel]);

  return (
    <div
      className="absolute inset-0 z-10 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)' }}
    >
      <div className="vlm-surface-card flex flex-col gap-4 p-5 w-[340px] shadow-[var(--shadow-pop)]">
        <div className="flex items-center gap-2">
          <ShieldCheck size={14} className="text-[var(--warning)]" />
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">{tt('diff.bypassTitle')}</span>
        </div>
        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
          {tt('diff.bypassBody')}
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-7 rounded-lg px-3 text-[12px] font-medium border border-[var(--border-faint)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors duration-200 ease-[var(--ease-out-soft)]"
          >
            {tt('common.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            autoFocus
            className="h-7 rounded-lg px-3 text-[12px] font-medium bg-[var(--warning)] text-[#0a0a0a] hover:opacity-90 transition-opacity duration-200 ease-[var(--ease-out-soft)]"
          >
            {tt('diff.applyAnyway')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ViolationPanel — amber chip above diff, not alarming red            */
/* ------------------------------------------------------------------ */

const KIND_LABELS: Record<ArchRuleKind, string> = {
  layer:              'layer',
  naming:             'naming',
  'forbidden-import': 'forbidden',
  'required-import':  'required',
  custom:             'custom'
};

function violationIcon(severity: ArchRuleViolation['severity']): React.ReactNode {
  if (severity === 'error')   return <AlertCircle size={10} className="shrink-0" />;
  if (severity === 'warning') return <AlertTriangle size={10} className="shrink-0" />;
  return <Info size={10} className="shrink-0" />;
}

interface ViolationPanelProps {
  violations: ArchRuleViolation[];
}

function ViolationPanel({ violations }: ViolationPanelProps) {
  if (violations.length === 0) return null;

  const order: Record<ArchRuleViolation['severity'], number> = { error: 0, warning: 1, info: 2 };
  const sorted = [...violations].sort((a, b) => order[a.severity] - order[b.severity]);

  // Use amber chip style instead of loud red to avoid alarming UX
  return (
    <div className="vlm-diff-violation-panel">
      <div className="vlm-diff-violation-header">
        <AlertTriangle size={10} className="shrink-0 text-[var(--warning)]" />
        <span className="vlm-mono-caps text-[9px] text-[var(--warning)]">Architecture</span>
        <span className="ml-auto font-mono text-[10px] tabular-nums text-[color-mix(in_srgb,var(--warning)_60%,transparent)]">
          {violations.length} issue{violations.length !== 1 ? 's' : ''}
        </span>
      </div>
      <div className="vlm-diff-violation-list">
        {sorted.map((v, i) => (
          <div
            key={i}
            className={cn(
              'vlm-diff-violation-row',
              v.severity === 'error'   && 'is-error',
              v.severity === 'warning' && 'is-warning',
              v.severity === 'info'    && 'is-info'
            )}
          >
            {violationIcon(v.severity)}
            <span className="vlm-violation-kind">{KIND_LABELS[v.ruleKind]}</span>
            <span className="vlm-violation-loc font-mono">
              {v.path}{v.line != null ? `:${v.line}` : ''}
            </span>
            <span className="vlm-violation-msg">{v.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ExternalChangeBanner — amber warning when file changed on disk      */
/* ------------------------------------------------------------------ */

interface ExternalChangeBannerProps {
  reloadInProgress: boolean;
  onReload: () => void;
  onForceApply: () => void;
  onReject: () => void;
}

function ExternalChangeBanner({ reloadInProgress, onReload, onForceApply, onReject }: ExternalChangeBannerProps) {
  const tt = useT();
  return (
    <div
      className="flex shrink-0 items-center gap-2.5 px-3 py-2 border-b border-[color-mix(in_srgb,var(--warning)_25%,transparent)]"
      style={{ background: 'color-mix(in srgb, var(--warning) 7%, transparent)' }}
    >
      <AlertTriangle size={11} className="shrink-0 text-[var(--warning)]" />
      <span className="flex-1 font-mono text-[11px] text-[var(--warning)] leading-snug">
        {tt('diff.externalChanged')}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onReload}
          disabled={reloadInProgress}
          className={cn(
            'flex h-6 items-center gap-1 rounded-md px-2 font-mono text-[10.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
            'border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] text-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--warning)] focus-visible:outline-offset-1',
            reloadInProgress && 'opacity-50 cursor-not-allowed'
          )}
        >
          {reloadInProgress ? (
            <Loader2 size={9} className="animate-spin" />
          ) : (
            <RefreshCw size={9} />
          )}
          {tt('diff.reloadDiff')}
        </button>
        <button
          type="button"
          onClick={onForceApply}
          className={cn(
            'flex h-6 items-center gap-1 rounded-md px-2 font-mono text-[10.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
            'border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] text-[var(--warning)] hover:bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--warning)] focus-visible:outline-offset-1'
          )}
        >
          {tt('diff.forceApply')}
        </button>
        <button
          type="button"
          onClick={onReject}
          className={cn(
            'flex h-6 items-center gap-1 rounded-md px-2 font-mono text-[10.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
            'border border-[var(--border-faint)] text-[var(--text-tertiary)] hover:text-rose-400 hover:border-[rgba(244,63,94,0.2)] hover:bg-[rgba(244,63,94,0.07)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-rose-400 focus-visible:outline-offset-1'
          )}
        >
          {tt('plan.reject')}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* NoChangesState                                                       */
/* ------------------------------------------------------------------ */

function NoChangesState() {
  const tt = useT();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center px-8">
      <FileCode size={18} className="text-[var(--text-muted)]" />
      <div className="flex flex-col gap-1">
        <p className="font-mono text-[12px] font-medium text-[var(--text-secondary)]">{tt('diff.noChanges')}</p>
        <p className="font-mono text-[11px] text-[var(--text-muted)]">
          {tt('diff.noChangesBody')}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* LoadingState                                                         */
/* ------------------------------------------------------------------ */

function LoadingState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3">
      <div className="vlm-diff-skeleton-block" style={{ width: '60%', height: 10 }} />
      <div className="vlm-diff-skeleton-block" style={{ width: '45%', height: 10 }} />
      <div className="vlm-diff-skeleton-block" style={{ width: '52%', height: 10 }} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* KbdHint — keyboard shortcut badge                                   */
/* ------------------------------------------------------------------ */

function KbdHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <kbd className="vlm-diff-kbd">{keys}</kbd>
      <span className="font-mono text-[10.5px] text-[var(--text-muted)]">{label}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Component                                                            */
/* ------------------------------------------------------------------ */

export function DiffPreviewOverlay() {
  const tt = useT();
  const active           = useDiff((s) => s.active);
  const setActive        = useDiff((s) => s.setActive);
  const clear            = useDiff((s) => s.clear);
  const externalChange   = useDiff((s) => s.externalChange);
  const markExternalChange = useDiff((s) => s.markExternalChange);

  const [editMode, setEditMode] = useState(false);
  const [editText, setEditText] = useState('');
  // Hunk review — ids the reviewer has skipped. Empty = the whole proposal
  // lands (the common case, and the one that keeps the plain 'apply' path).
  const [rejectedHunks, setRejectedHunks] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    setRejectedHunks(new Set());
  }, [active?.id]);
  const toggleHunk = useCallback((hunkId: number) => {
    setRejectedHunks((prev) => {
      const next = new Set(prev);
      if (next.has(hunkId)) next.delete(hunkId);
      else next.add(hunkId);
      return next;
    });
  }, []);
  // Redirect note — optional steering text that rides back with a Reject so
  // the agent's retry follows the user's instruction instead of guessing.
  const [redirectNote, setRedirectNote] = useState('');
  useEffect(() => {
    setRedirectNote('');
  }, [active?.id]);
  const [entering, setEntering] = useState(false);
  const [reloadInProgress, setReloadInProgress] = useState(false);

  // While the approval is up the agent stays busy; tell App's global Escape
  // handler to stand down so Escape rejects this diff without aborting the run.
  useRegisterOverlay('diff-approval', active !== null);

  // Track whether force-apply was triggered so the tool result carries the override note.
  const forceAppliedRef = useRef(false);

  // ── Verify state ────────────────────────────────────────────────
  const [verifyConfig, setVerifyConfig] = useState<VerifyConfig | null>(null);
  const [verifyResults, setVerifyResults] = useState<VerifyResult[]>([]);
  const [verifyRunning, setVerifyRunning] = useState(false);
  const [showBypassModal, setShowBypassModal] = useState(false);
  const pendingApplyRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    window.api.verify.getConfig().then(setVerifyConfig).catch(() => null);
  }, []);

  useEffect(() => {
    const unsub = window.api.verify.onStageUpdate((result) => {
      setVerifyResults((prev) => {
        const idx = prev.findIndex((r) => r.stage === result.stage);
        if (idx === -1) return [...prev, result];
        const next = [...prev];
        next[idx] = result;
        return next;
      });
      if (result.status !== 'running') {
        setVerifyResults((prev) => {
          const anyRunning = prev.some((r) => r.status === 'running');
          if (!anyRunning) setVerifyRunning(false);
          return prev;
        });
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!active || !verifyConfig?.enabled) return;
    setVerifyResults([]);
    setVerifyRunning(true);
    window.api.verify.run([active.path]).then((results) => {
      setVerifyResults(results);
      setVerifyRunning(false);
    }).catch(() => setVerifyRunning(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  const anyFail       = verifyResults.some((r) => r.status === 'fail' || r.status === 'error');
  const anyArchError  = (active?.violations ?? []).some((v) => v.severity === 'error');
  const applyBlocked  = verifyRunning || (verifyConfig?.blockOnFail === true && anyFail) || anyArchError;

  // ── Transition state ─────────────────────────────────────────────
  useEffect(() => {
    if (active) {
      setEditMode(false);
      setEditText(active.proposed);
      forceAppliedRef.current = false;
      requestAnimationFrame(() => setEntering(true));
    } else {
      setEntering(false);
      setVerifyResults([]);
      setVerifyRunning(false);
    }
  }, [active]);

  // Clear external-change warning whenever a fresh diff request arrives (active.id changes).
  useEffect(() => {
    markExternalChange(null);
    setReloadInProgress(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  useEffect(() => {
    const unsub = window.api.diff.onRequest((req) => setActive(req));
    return unsub;
  }, [setActive]);

  // Subscribe to external-change notifications from main.
  useEffect(() => {
    const unsub = window.api.diff.onExternalChange((payload) => {
      markExternalChange(payload);
    });
    return unsub;
  }, [markExternalChange]);

  // Hunks of the active proposal — the review unit. Recomputed only when the
  // blobs change; the overlay renders one file at a time so this is cheap.
  const hunks = useMemo(
    () => (active ? splitHunks(computeLineDiff(active.current, active.proposed)) : []),
    [active?.current, active?.proposed] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const acceptedCount = hunks.length - rejectedHunks.size;
  const partialReview = !editMode && hunks.length > 1 && rejectedHunks.size > 0;
  // What actually lands on disk — the footer counter must not keep promising
  // the full proposal once hunks are skipped.
  const outgoingLength = useMemo(() => {
    if (editMode) return editText.length;
    if (!active || !partialReview) return active?.proposed.length ?? 0;
    return composeSelected(computeLineDiff(active.current, active.proposed), rejectedHunks).length;
  }, [active, editMode, editText, partialReview, rejectedHunks]);

  const doApply = useCallback((opts?: { forceOverride?: boolean }) => {
    if (!active) return;
    const externalChangeOverride = opts?.forceOverride === true || forceAppliedRef.current;
    if (editMode) {
      window.api.diff.respond({ id: active.id, decision: 'edit', edited: editText, externalChangeOverride });
    } else if (rejectedHunks.size > 0 && hunks.length > 0) {
      const summary = rejectionSummary(hunks, rejectedHunks);
      if (rejectedHunks.size === hunks.length) {
        // Nothing left to write — a partial apply that keeps every original
        // line is a rejection, and writing the file unchanged would falsely
        // record the agent's read state as fresh.
        window.api.diff.respond({ id: active.id, decision: 'reject', instruction: summary });
      } else {
        const rows = computeLineDiff(active.current, active.proposed);
        window.api.diff.respond({
          id: active.id,
          decision: 'edit',
          edited: composeSelected(rows, rejectedHunks),
          instruction: summary,
          externalChangeOverride
        });
      }
    } else {
      window.api.diff.respond({ id: active.id, decision: 'apply', externalChangeOverride });
    }
    window.api.verify.cancel().catch(() => null);
    clear();
  }, [active, editMode, editText, clear, rejectedHunks, hunks]);

  const anyBlockingIssue = anyFail || anyArchError;

  const handleApplyShift = useCallback((e: React.MouseEvent) => {
    if (!active) return;
    if (e.shiftKey && anyBlockingIssue) {
      pendingApplyRef.current = doApply;
      setShowBypassModal(true);
      return;
    }
    if (!applyBlocked) doApply();
  }, [active, applyBlocked, anyBlockingIssue, doApply]);

  const handleBypassConfirm = useCallback(() => {
    setShowBypassModal(false);
    pendingApplyRef.current?.();
    pendingApplyRef.current = null;
  }, []);

  const handleBypassCancel = useCallback(() => {
    setShowBypassModal(false);
    pendingApplyRef.current = null;
  }, []);

  const handleReject = useCallback(() => {
    if (!active) return;
    const instruction = redirectNote.trim() || undefined;
    window.api.diff.respond({ id: active.id, decision: 'reject', ...(instruction ? { instruction } : {}) });
    window.api.verify.cancel().catch(() => null);
    setRedirectNote('');
    clear();
  }, [active, clear, redirectNote]);

  // Apply this edit AND auto-approve the rest of the agent's edits this
  // session (switches to accept-edits mode). Turns a 10-file refactor's 10
  // confirmations into one — the remaining writes flow through the queue's
  // shouldAutoApproveDiff short-circuit.
  const handleApplyAllSession = useCallback(() => {
    if (!active || applyBlocked) return;
    void usePermissions.getState().setMode('accept-edits');
    doApply();
  }, [active, applyBlocked, doApply]);

  const toggleEdit = useCallback(() => {
    setEditMode((prev) => !prev);
  }, []);

  // Reload diff: asks main to re-read the file and re-broadcast the request
  // with the fresh on-disk content as the new baseline.
  const handleReloadDiff = useCallback(() => {
    if (!active || reloadInProgress) return;
    setReloadInProgress(true);
    window.api.diff.refreshCurrent(active.id).catch(() => {
      setReloadInProgress(false);
    });
    // reloadInProgress resets via the active?.id effect when setActive fires.
  }, [active, reloadInProgress]);

  // Force-apply: proceed despite the external change; sets the override flag so
  // the tool result receives the explanatory note.
  const handleForceApply = useCallback(() => {
    if (!active) return;
    forceAppliedRef.current = true;
    markExternalChange(null);
    doApply({ forceOverride: true });
  }, [active, markExternalChange, doApply]);

  // Keyboard:
  //   Esc            → reject
  //   Cmd/Ctrl+Enter → apply (if not blocked, not in textarea)
  //   e              → toggle edit mode (when not in a text field)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleReject();
        return;
      }
      const inTextField =
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT');
      const isApplyKey = e.key === 'Enter' && (e.metaKey || e.ctrlKey);
      if (isApplyKey && !editMode && !applyBlocked && !inTextField) {
        e.preventDefault();
        doApply();
        return;
      }
      // `e` toggles edit mode — only when the user isn't already typing in a
      // field somewhere else in the renderer (chat input, settings search, etc.)
      if (e.key === 'e' && !e.metaKey && !e.ctrlKey && !e.altKey && !inTextField) {
        e.preventDefault();
        setEditMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, editMode, applyBlocked, doApply, handleReject]);

  if (!active) return null;
  // Suppress the heavy modal while the next request is still streaming
  // its proposed bytes. Without this, applying one diff in a multi-file
  // edit batch instantly remounts the shell in an empty / loading state
  // — the user reads that as "my approval didn't take effect" because
  // visually the modal never went away. Only render once we have either
  // existing file content or proposed bytes to diff against.
  if (active.proposed.length === 0 && active.current.length === 0) return null;

  const kind      = KIND_CONFIG[active.kind];
  const noChanges = !editMode && active.current === active.proposed && active.current.length > 0;
  const loading   = !editMode && active.proposed.length === 0;

  // Detect platform for keyboard hint display
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
  const applyShortcut = isMac ? '⌘⏎' : 'Ctrl+⏎';

  // Whether the external-change banner applies to the current active diff.
  const showExternalBanner = externalChange !== null && externalChange.id === active.id;

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center',
        'transition-opacity duration-200',
        entering ? 'opacity-100' : 'opacity-0'
      )}
      style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(14px) saturate(0.5)' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Card */}
      <div
        className={cn(
          'vlm-surface-card vlm-diff-shell flex flex-col relative',
          'transition-transform duration-200 ease-[var(--ease-spring)]',
          entering ? 'translate-y-0' : 'translate-y-3'
        )}
      >
        {/* Bypass modal overlay */}
        {showBypassModal && (
          <BypassModal onConfirm={handleBypassConfirm} onCancel={handleBypassCancel} />
        )}

        {/* ─────────────────────────────────────── Header */}
        <header className="vlm-diff-header">
          <FileDiff size={13} className="shrink-0 text-[var(--text-muted)]" />

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <PathDisplay path={active.path} />
            {active.reason && (
              <p className="font-mono text-[11px] leading-snug text-[var(--text-muted)] truncate" title={active.reason}>
                {active.reason}
              </p>
            )}
            <SourceChatLine sourceChatId={active.sourceChatId} />
            {active.scope && (
              <p
                className="truncate font-mono text-[11px] leading-snug"
                style={{ color: active.scope === 'outside' ? 'var(--warning)' : 'var(--text-tertiary)' }}
              >
                {active.scope === 'outside' ? tt('diff.scopeOutside') : tt('diff.scopeScratch')}
              </p>
            )}
          </div>

          {/* Kind chip */}
          <span className={kind.cls}>{kind.label}</span>

          {/* Close */}
          <button
            type="button"
            onClick={handleReject}
            aria-label={tt('diff.rejectClose')}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors duration-200 ease-[var(--ease-out-soft)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2"
          >
            <X size={13} />
          </button>
        </header>

        {/* ─────────────────────────────────────── Verify strip */}
        {verifyConfig?.enabled && (
          <VerifyStrip results={verifyResults} isRunning={verifyRunning} />
        )}

        {/* ─────────────────────────────────────── Architectural violations */}
        {active.violations && active.violations.length > 0 && (
          <ViolationPanel violations={active.violations} />
        )}

        {/* ─────────────────────────────────────── External-change warning */}
        {showExternalBanner && (
          <ExternalChangeBanner
            reloadInProgress={reloadInProgress}
            onReload={handleReloadDiff}
            onForceApply={handleForceApply}
            onReject={handleReject}
          />
        )}

        {/* ─────────────────────────────────────── Diff body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Editor pane */}
          <div className="vlm-diff-pane flex-1 overflow-hidden">
            {loading ? (
              <LoadingState />
            ) : noChanges ? (
              <NoChangesState />
            ) : editMode ? (
              <textarea
                className="vlm-diff-edit-textarea"
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                aria-label={tt('diff.editAria')}
              />
            ) : (
              <UnifiedDiffView
                original={active.current}
                modified={active.proposed}
                {...(hunks.length > 1
                  ? { review: { rejected: rejectedHunks, onToggle: toggleHunk } }
                  : {})}
              />
            )}
          </div>

          {/* Change impact side panel */}
          <ChangeImpactPanel changedPath={active.path} />
        </div>

        {/* ─────────────────────────────────────── Redirect note (optional) */}
        <div className="border-t border-[var(--border-faint)] px-3 py-1.5">
          <input
            type="text"
            value={redirectNote}
            onChange={(e) => setRedirectNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && redirectNote.trim()) {
                e.preventDefault();
                handleReject();
              }
            }}
            placeholder={tt('diff.redirectPlaceholder')}
            aria-label={tt('diff.redirectPlaceholder')}
            spellCheck={false}
            className="w-full bg-transparent font-mono text-[11.5px] text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>

        {/* ─────────────────────────────────────── Action bar (sticky bottom) */}
        <footer className="vlm-diff-action-bar">
          {/* File size hint */}
          <span className="mr-auto font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
            {active.current.length === 0 && !partialReview
              ? `+${active.proposed.length} chars`
              : `${active.current.length} → ${outgoingLength} chars`}
          </span>

          {/* Keyboard hints */}
          <span className="flex items-center gap-3 mr-2">
            <KbdHint keys="Esc" label={tt('diff.kbdReject')} />
            <KbdHint keys="E" label={editMode ? tt('diff.kbdLeaveEdit') : tt('diff.kbdEdit')} />
            <KbdHint keys={applyShortcut} label={tt('diff.kbdApply')} />
          </span>

          {/* Apply all this session — ghost; auto-approves the agent's
              remaining edits so a multi-file change isn't N separate prompts */}
          <button
            type="button"
            onClick={handleApplyAllSession}
            disabled={verifyRunning || (applyBlocked && anyBlockingIssue)}
            title={tt('diff.applyAllTitle')}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
              'border border-[var(--border-faint)] text-[var(--text-secondary)]',
              'hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-default)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2',
              (verifyRunning || (applyBlocked && anyBlockingIssue)) && 'opacity-40 cursor-not-allowed'
            )}
          >
            <Layers size={12} />
            <span>{tt('diff.applyAllSession')}</span>
          </button>

          {/* Reject — subtle rose, no loud background */}
          <button
            type="button"
            onClick={handleReject}
            className={cn(
              'h-8 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
              'text-[var(--text-tertiary)] hover:text-rose-400 hover:bg-[rgba(244,63,94,0.07)]',
              'border border-[var(--border-faint)] hover:border-[rgba(244,63,94,0.2)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-rose-400 focus-visible:outline-offset-2'
            )}
          >
            {tt('plan.reject')}
          </button>

          {/* Edit then apply — ghost toggle */}
          <button
            type="button"
            onClick={toggleEdit}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-200 ease-[var(--ease-out-soft)]',
              'border focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2',
              editMode
                ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'border-[var(--border-faint)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-default)]'
            )}
          >
            {editMode ? <Check size={12} /> : <Pencil size={12} />}
            <span>{editMode ? tt('card.preview') : tt('plan.edit')}</span>
          </button>

          {/* Apply — primary CTA; blocked while verifying or on hard failures */}
          <button
            type="button"
            onClick={handleApplyShift}
            autoFocus
            disabled={verifyRunning}
            title={applyBlocked && anyBlockingIssue ? tt('diff.bypassHint') : undefined}
            className={cn(
              'vlm-cta focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2',
              (verifyRunning || (applyBlocked && anyBlockingIssue)) && 'opacity-40 cursor-not-allowed'
            )}
          >
            {verifyRunning ? (
              <span className="flex items-center gap-1.5">
                <Loader2 size={11} className="animate-spin" />
                {tt('diff.verifying')}
              </span>
            ) : partialReview ? (
              tt('diff.applyPartial', { n: String(acceptedCount), total: String(hunks.length) })
            ) : (
              editMode ? tt('diff.applyEdit') : tt('diff.apply')
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}
