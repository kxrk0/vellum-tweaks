import { useEffect, useRef, useState, useCallback } from 'react';
import { DiffEditor, Editor } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { X, FileDiff, Pencil, Check, GitFork, ShieldCheck, Loader2, AlertTriangle, AlertCircle, Info, FileCode, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDiff } from '@/stores/diff';
import { useEditor } from '@/stores/editor';
import type { EditorOpenedFile, VerifyConfig, VerifyResult, VerifyStage, VerifyStatus, ArchRuleViolation, ArchRuleKind } from '@shared/types';
import type { DiffRequestPayload, DependencyGraph } from '@shared/types';

/* ------------------------------------------------------------------ */
/* Vellum-dark Monaco theme — registered once globally                 */
/* ------------------------------------------------------------------ */

let themeRegistered = false;

function ensureVellumTheme(monaco: typeof Monaco): void {
  if (themeRegistered) return;
  themeRegistered = true;
  monaco.editor.defineTheme('vellum-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '',           foreground: 'e4e4e4' },
      { token: 'comment',   foreground: '525252', fontStyle: 'italic' },
      { token: 'keyword',   foreground: 'a3a3a3', fontStyle: 'bold' },
      { token: 'string',    foreground: 'c4c4c4' },
      { token: 'number',    foreground: 'a8a8a8' },
      { token: 'type',      foreground: 'd4d4d4' },
      { token: 'class',     foreground: 'e4e4e4', fontStyle: 'bold' },
      { token: 'function',  foreground: 'cccccc' },
      { token: 'variable',  foreground: 'e4e4e4' },
      { token: 'operator',  foreground: '737373' },
      { token: 'delimiter', foreground: '525252' }
    ],
    colors: {
      'editor.background':                     '#0e0e0e',
      'editor.foreground':                     '#e4e4e4',
      'editor.lineHighlightBackground':        '#1d1d1d',
      'editor.lineHighlightBorder':            '#00000000',
      'editor.selectionBackground':            '#2c2c2c',
      'editor.inactiveSelectionBackground':    '#1f1f1f',
      'editorLineNumber.foreground':           '#404040',
      'editorLineNumber.activeForeground':     '#737373',
      'editorCursor.foreground':               '#ffffff',
      'editorWhitespace.foreground':           '#2c2c2c',
      'editorIndentGuide.background1':         '#1f1f1f',
      'editorIndentGuide.activeBackground1':   '#2c2c2c',
      'editorBracketMatch.background':         '#2c2c2c',
      'editorBracketMatch.border':             '#404040',
      'editorWidget.background':               '#161616',
      'editorWidget.border':                   '#2c2c2c',
      'editorSuggestWidget.background':        '#161616',
      'editorSuggestWidget.border':            '#2c2c2c',
      'editorSuggestWidget.selectedBackground':'#1d1d1d',
      'input.background':                      '#1d1d1d',
      'input.border':                          '#2c2c2c',
      'editorWidget.foreground':               '#e4e4e4',
      'scrollbarSlider.background':            '#2c2c2c80',
      'scrollbarSlider.hoverBackground':       '#40404080',
      'scrollbarSlider.activeBackground':      '#404040',
      'diffEditor.insertedTextBackground':     '#50e3c21a',
      'diffEditor.removedTextBackground':      '#ee00001a',
      'diffEditor.insertedLineBackground':     '#50e3c212',
      'diffEditor.removedLineBackground':      '#ee000012',
      'diffEditorGutter.insertedLineBackground': '#50e3c20d',
      'diffEditorGutter.removedLineBackground':  '#ee00000d',
    }
  });
}

/* ------------------------------------------------------------------ */
/* Language inference                                                   */
/* ------------------------------------------------------------------ */

function langFromPath(p: string): string {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript',
    js: 'javascript', jsx: 'javascript',
    json: 'json', jsonc: 'json',
    css: 'css', scss: 'scss', less: 'less',
    html: 'html', htm: 'html',
    md: 'markdown', mdx: 'markdown',
    py: 'python', rb: 'ruby', go: 'go',
    rs: 'rust', java: 'java', c: 'c', cpp: 'cpp',
    sh: 'shell', bash: 'shell', zsh: 'shell',
    yaml: 'yaml', yml: 'yaml', toml: 'toml',
    xml: 'xml', svg: 'xml',
    sql: 'sql', graphql: 'graphql',
    dockerfile: 'dockerfile'
  };
  return map[ext] ?? 'plaintext';
}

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
/* Kind chip                                                            */
/* ------------------------------------------------------------------ */

const KIND_CONFIG = {
  create:    { label: 'CREATE',    cls: 'vlm-diff-kind-chip is-create'    },
  overwrite: { label: 'OVERWRITE', cls: 'vlm-diff-kind-chip is-overwrite' },
  patch:     { label: 'PATCH',     cls: 'vlm-diff-kind-chip is-patch'     }
} satisfies Record<DiffRequestPayload['kind'], { label: string; cls: string }>;

/* ------------------------------------------------------------------ */
/* Monaco options                                                       */
/* ------------------------------------------------------------------ */

const DIFF_OPTIONS: Monaco.editor.IDiffEditorConstructionOptions = {
  readOnly: true,
  renderSideBySide: true,
  fontSize: 12,
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  lineNumbers: 'on',
  scrollBeyondLastLine: false,
  minimap: { enabled: false },
  folding: false,
  renderLineHighlight: 'none',
  scrollbar: { verticalScrollbarSize: 5, horizontalScrollbarSize: 5 },
  padding: { top: 14, bottom: 14 },
  renderIndicators: true,
  originalEditable: false,
};

const EDIT_OPTIONS: Monaco.editor.IStandaloneEditorConstructionOptions = {
  readOnly: false,
  fontSize: 12,
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  lineNumbers: 'on',
  scrollBeyondLastLine: false,
  minimap: { enabled: false },
  folding: true,
  scrollbar: { verticalScrollbarSize: 5, horizontalScrollbarSize: 5 },
  padding: { top: 14, bottom: 14 },
};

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
  const openTab = useEditor((s) => s.openTab);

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

  function handleOpenDependent(dep: string): void {
    window.api.editor.openFile(dep)
      .then((file: EditorOpenedFile) => { openTab(file); })
      .catch(() => { /* file might not be readable */ });
  }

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
          const display = dep.length > 32 ? `…${dep.slice(-32)}` : dep;
          return (
            <button
              key={dep}
              type="button"
              title={dep}
              aria-label={`Open affected file: ${dep}`}
              onClick={() => handleOpenDependent(dep)}
              className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-1"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-secondary)]">{display}</span>
            </button>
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
  if (results.length === 0 && !isRunning) return null;
  return (
    <div className="vlm-verify-strip">
      <ShieldCheck size={11} className="shrink-0 text-[var(--text-muted)]" />
      <span className="vlm-mono-caps text-[9px] mr-1">Verify</span>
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
          Running...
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
      <div className="vlm-surface-card flex flex-col gap-4 p-5 w-[340px] shadow-[0_16px_40px_-8px_rgba(0,0,0,0.7)]">
        <div className="flex items-center gap-2">
          <ShieldCheck size={14} className="text-[var(--warning)]" />
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">Bypass verification?</span>
        </div>
        <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
          Verification found issues. Applying anyway may introduce errors. Continue?
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-7 rounded px-3 text-[12px] font-medium border border-[var(--border-faint)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors duration-120"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            autoFocus
            className="h-7 rounded px-3 text-[12px] font-medium bg-[var(--warning)] text-[#0a0a0a] hover:opacity-90 transition-opacity duration-120"
          >
            Apply Anyway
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
        <span className="ml-auto font-mono text-[10px] tabular-nums text-[rgba(245,166,35,0.6)]">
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
  return (
    <div
      className="flex shrink-0 items-center gap-2.5 px-3 py-2 border-b border-[rgba(245,166,35,0.25)]"
      style={{ background: 'rgba(245,166,35,0.07)' }}
    >
      <AlertTriangle size={11} className="shrink-0 text-[var(--warning)]" />
      <span className="flex-1 font-mono text-[11px] text-[var(--warning)] leading-snug">
        This file changed on disk while you were reviewing.
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onReload}
          disabled={reloadInProgress}
          className={cn(
            'flex h-6 items-center gap-1 rounded px-2 font-mono text-[10.5px] font-medium transition-colors duration-120',
            'border border-[rgba(245,166,35,0.35)] text-[var(--warning)] hover:bg-[rgba(245,166,35,0.12)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--warning)] focus-visible:outline-offset-1',
            reloadInProgress && 'opacity-50 cursor-not-allowed'
          )}
        >
          {reloadInProgress ? (
            <Loader2 size={9} className="animate-spin" />
          ) : (
            <RefreshCw size={9} />
          )}
          Reload diff
        </button>
        <button
          type="button"
          onClick={onForceApply}
          className={cn(
            'flex h-6 items-center gap-1 rounded px-2 font-mono text-[10.5px] font-medium transition-colors duration-120',
            'border border-[rgba(245,166,35,0.35)] text-[var(--warning)] hover:bg-[rgba(245,166,35,0.12)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--warning)] focus-visible:outline-offset-1'
          )}
        >
          Force apply
        </button>
        <button
          type="button"
          onClick={onReject}
          className={cn(
            'flex h-6 items-center gap-1 rounded px-2 font-mono text-[10.5px] font-medium transition-colors duration-120',
            'border border-[var(--border-faint)] text-[var(--text-tertiary)] hover:text-rose-400 hover:border-[rgba(244,63,94,0.2)] hover:bg-[rgba(244,63,94,0.07)]',
            'focus-visible:outline focus-visible:outline-1 focus-visible:outline-rose-400 focus-visible:outline-offset-1'
          )}
        >
          Reject
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* NoChangesState                                                       */
/* ------------------------------------------------------------------ */

function NoChangesState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center px-8">
      <FileCode size={18} className="text-[var(--text-muted)]" />
      <div className="flex flex-col gap-1">
        <p className="font-mono text-[12px] font-medium text-[var(--text-secondary)]">No changes</p>
        <p className="font-mono text-[11px] text-[var(--text-muted)]">
          Proposed content is identical to the current file.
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
/* QueueStrip — surfaces other pending diffs with bulk actions         */
/* ------------------------------------------------------------------ */

function basename(p: string): string {
  const n = p.replace(/\\/g, '/');
  const slash = n.lastIndexOf('/');
  return slash === -1 ? n : n.slice(slash + 1);
}

function QueueStrip({
  queue,
  activeId,
  onPick,
  onApplyAll,
  onRejectAll,
}: {
  queue: DiffRequestPayload[];
  activeId: string;
  onPick: (req: DiffRequestPayload) => void;
  onApplyAll: () => void;
  onRejectAll: () => void;
}) {
  return (
    <div
      className="flex items-center gap-2 border-b px-3 py-1.5"
      style={{
        background: 'var(--bg-elevated)',
        borderColor: 'var(--border-faint)',
      }}
    >
      <span className="vlm-mono-caps shrink-0" style={{ color: 'var(--text-tertiary)' }}>
        {queue.length} pending
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {queue.map((req) => {
          const isActive = req.id === activeId;
          return (
            <button
              key={req.id}
              type="button"
              onClick={() => onPick(req)}
              title={req.path}
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors',
                isActive
                  ? 'bg-[var(--bg-overlay)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-overlay)] hover:text-[var(--text-secondary)]'
              )}
            >
              {basename(req.path)}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onRejectAll}
        className="vlm-focus-ring shrink-0 rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors"
        style={{
          borderColor: 'var(--border)',
          color: 'var(--text-muted)',
        }}
        title="Reject every pending diff"
      >
        Reject all
      </button>
      <button
        type="button"
        onClick={onApplyAll}
        className="vlm-focus-ring shrink-0 rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors"
        style={{
          borderColor: 'var(--text-primary)',
          color: 'var(--text-primary)',
        }}
        title="Apply every pending diff in one go"
      >
        Apply all
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Component                                                            */
/* ------------------------------------------------------------------ */

export function DiffPreviewOverlay() {
  const active           = useDiff((s) => s.active);
  const queue            = useDiff((s) => s.queue);
  const setActive        = useDiff((s) => s.setActive);
  const enqueue          = useDiff((s) => s.enqueue);
  const resolveDiff      = useDiff((s) => s.resolve);
  const clear            = useDiff((s) => s.clear);
  const externalChange   = useDiff((s) => s.externalChange);
  const markExternalChange = useDiff((s) => s.markExternalChange);

  const [editMode, setEditMode] = useState(false);
  const [editText, setEditText] = useState('');
  const [entering, setEntering] = useState(false);
  const [reloadInProgress, setReloadInProgress] = useState(false);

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
    const unsub = window.api.diff.onRequest((req) => enqueue(req));
    return unsub;
  }, [enqueue]);

  // Subscribe to external-change notifications from main.
  useEffect(() => {
    const unsub = window.api.diff.onExternalChange((payload) => {
      markExternalChange(payload);
    });
    return unsub;
  }, [markExternalChange]);

  const doApply = useCallback((opts?: { forceOverride?: boolean }) => {
    if (!active) return;
    const externalChangeOverride = opts?.forceOverride === true || forceAppliedRef.current;
    if (editMode) {
      window.api.diff.respond({ id: active.id, decision: 'edit', edited: editText, externalChangeOverride });
    } else {
      window.api.diff.respond({ id: active.id, decision: 'apply', externalChangeOverride });
    }
    window.api.verify.cancel().catch(() => null);
    resolveDiff(active.id);
  }, [active, editMode, editText, resolveDiff]);

  const anyBlockingIssue = anyFail || anyArchError;

  const handleApply = useCallback(() => {
    if (!active) return;
    if (applyBlocked && anyBlockingIssue) return;
    doApply();
  }, [active, applyBlocked, anyBlockingIssue, doApply]);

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
    window.api.diff.respond({ id: active.id, decision: 'reject' });
    window.api.verify.cancel().catch(() => null);
    resolveDiff(active.id);
  }, [active, resolveDiff]);

  // ── Bulk actions: apply/reject every pending diff in one click ──
  const handleApplyAll = useCallback(() => {
    if (queue.length === 0) return;
    for (const req of queue) {
      window.api.diff.respond({ id: req.id, decision: 'apply' });
    }
    window.api.verify.cancel().catch(() => null);
    clear();
  }, [queue, clear]);

  const handleRejectAll = useCallback(() => {
    if (queue.length === 0) return;
    for (const req of queue) {
      window.api.diff.respond({ id: req.id, decision: 'reject' });
    }
    window.api.verify.cancel().catch(() => null);
    clear();
  }, [queue, clear]);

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

  const lang      = langFromPath(active.path);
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
          </div>

          {/* Kind chip */}
          <span className={kind.cls}>{kind.label}</span>

          {/* Close */}
          <button
            type="button"
            onClick={handleReject}
            aria-label="Reject and close"
            className="grid h-6 w-6 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors duration-120 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2"
          >
            <X size={13} />
          </button>
        </header>

        {/* ─────────────────────────────────────── Queue strip */}
        {queue.length > 1 && (
          <QueueStrip
            queue={queue}
            activeId={active.id}
            onPick={setActive}
            onApplyAll={handleApplyAll}
            onRejectAll={handleRejectAll}
          />
        )}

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
              <Editor
                height="100%"
                language={lang}
                value={editText}
                onChange={(val) => setEditText(val ?? '')}
                theme="vellum-dark"
                beforeMount={ensureVellumTheme}
                options={EDIT_OPTIONS}
              />
            ) : (
              <DiffEditor
                height="100%"
                language={lang}
                original={active.current}
                modified={active.proposed}
                theme="vellum-dark"
                beforeMount={ensureVellumTheme}
                options={DIFF_OPTIONS}
              />
            )}
          </div>

          {/* Change impact side panel */}
          <ChangeImpactPanel changedPath={active.path} />
        </div>

        {/* ─────────────────────────────────────── Action bar (sticky bottom) */}
        <footer className="vlm-diff-action-bar">
          {/* File size hint */}
          <span className="mr-auto font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
            {active.current.length === 0
              ? `+${active.proposed.length} chars`
              : `${active.current.length} → ${editMode ? editText.length : active.proposed.length} chars`}
          </span>

          {/* Keyboard hints */}
          <span className="flex items-center gap-3 mr-2">
            <KbdHint keys="Esc" label="reject" />
            <KbdHint keys="E" label={editMode ? 'leave edit' : 'edit'} />
            <KbdHint keys={applyShortcut} label="apply" />
          </span>

          {/*
           * TODO (permission-rules inline shortcut):
           * Insert an "Always allow this" button here that calls:
           *   window.api.permissionRules.saveWorkspace([
           *     ...currentWorkspaceRules,
           *     { pattern: `Edit(${active.path})`, effect: 'allow' }
           *   ])
           * The button should only appear when active.kind !== 'create' and
           * must NOT interfere with the existing approve/reject flow.
           * Render it to the left of this footer cluster (after the char hint span).
           */}

          {/* Reject — subtle rose, no loud background */}
          <button
            type="button"
            onClick={handleReject}
            className={cn(
              'h-8 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-120',
              'text-[var(--text-tertiary)] hover:text-rose-400 hover:bg-[rgba(244,63,94,0.07)]',
              'border border-[var(--border-faint)] hover:border-[rgba(244,63,94,0.2)]',
              'focus-visible:outline focus-visible:outline-1 focus-visible:outline-rose-400 focus-visible:outline-offset-2'
            )}
          >
            Reject
          </button>

          {/* Edit then apply — ghost toggle */}
          <button
            type="button"
            onClick={toggleEdit}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-120',
              'border focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2',
              editMode
                ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'border-[var(--border-faint)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-default)]'
            )}
          >
            {editMode ? <Check size={12} /> : <Pencil size={12} />}
            <span>{editMode ? 'Preview' : 'Edit'}</span>
          </button>

          {/* Apply — primary CTA; blocked while verifying or on hard failures */}
          <button
            type="button"
            onClick={handleApplyShift}
            autoFocus
            disabled={verifyRunning}
            title={applyBlocked && anyBlockingIssue ? 'Shift+click to bypass verification' : undefined}
            className={cn(
              'vlm-cta focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2',
              (verifyRunning || (applyBlocked && anyBlockingIssue)) && 'opacity-40 cursor-not-allowed'
            )}
          >
            {verifyRunning ? (
              <span className="flex items-center gap-1.5">
                <Loader2 size={11} className="animate-spin" />
                Verifying
              </span>
            ) : (
              editMode ? 'Apply Edit' : 'Apply'
            )}
          </button>
        </footer>
      </div>
    </div>
  );
}
