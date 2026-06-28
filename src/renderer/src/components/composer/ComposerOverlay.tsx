import { useEffect, useRef, useState, useCallback } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import ReactMarkdown from 'react-markdown';
import { X, ChevronRight, ChevronDown, Layers, FileText, FileX, FilePlus, FileEdit, Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ComposerPlan, ComposerStep, ComposerFileChange, ComposerRequestPayload } from '@shared/types';

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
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

const ACTION_CONFIG = {
  create:  { label: 'CREATE', cls: 'vlm-composer-action-chip is-create', Icon: FilePlus   },
  modify:  { label: 'MODIFY', cls: 'vlm-composer-action-chip is-modify', Icon: FileEdit   },
  delete:  { label: 'DELETE', cls: 'vlm-composer-action-chip is-delete', Icon: FileX      },
  rename:  { label: 'RENAME', cls: 'vlm-composer-action-chip is-rename', Icon: FileText   }
} satisfies Record<ComposerFileChange['action'], { label: string; cls: string; Icon: React.FC<{ size?: number; className?: string }> }>;

const DIFF_OPTIONS = {
  readOnly: true,
  renderSideBySide: true,
  fontSize: 11,
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  lineNumbers: 'on' as const,
  scrollBeyondLastLine: false,
  minimap: { enabled: false },
  folding: false,
  renderLineHighlight: 'none' as const,
  scrollbar: { verticalScrollbarSize: 4, horizontalScrollbarSize: 4 },
  padding: { top: 8, bottom: 8 }
};

/* ------------------------------------------------------------------ */
/* Internal types                                                       */
/* ------------------------------------------------------------------ */

interface ActiveRequest {
  id: string;
  plan: ComposerPlan;
}

/* ------------------------------------------------------------------ */
/* StatusDot                                                            */
/* ------------------------------------------------------------------ */

function StatusDot({ checked, fileCount }: { checked: number; fileCount: number }) {
  if (fileCount === 0) return <span className="vlm-composer-status-dot is-empty" />;
  if (checked === fileCount) return <span className="vlm-composer-status-dot is-full" />;
  if (checked > 0) return <span className="vlm-composer-status-dot is-partial" />;
  return <span className="vlm-composer-status-dot is-none" />;
}

/* ------------------------------------------------------------------ */
/* FileRow — per-file entry with expand/diff toggle                    */
/* ------------------------------------------------------------------ */

function FileRow({
  file,
  checked,
  onToggleCheck
}: {
  file: ComposerFileChange;
  checked: boolean;
  onToggleCheck: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const actionCfg = ACTION_CONFIG[file.action];
  const displayPath = file.path.replace(/\\/g, '/');
  const lang = langFromPath(file.path);
  const isEditable = file.action === 'create' || file.action === 'modify';

  return (
    <div className="vlm-composer-file-row">
      <div className="flex items-center gap-2 px-4 py-2.5">
        {/* Checkbox */}
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggleCheck(file.path)}
          className="vlm-composer-checkbox"
        />

        {/* Action chip */}
        <span className={cn(actionCfg.cls, 'shrink-0')}>
          {actionCfg.label}
        </span>

        {/* Path */}
        <span
          className="flex-1 truncate font-mono text-[11px] text-[var(--text-secondary)] leading-none"
          title={displayPath}
        >
          {displayPath}
          {file.action === 'rename' && file.newPath && (
            <span className="text-[var(--text-muted)]">
              {' '}→ {file.newPath.replace(/\\/g, '/')}
            </span>
          )}
        </span>

        {/* Toggle diff */}
        {isEditable && (
          <button
            type="button"
            onClick={() => setExpanded((s) => !s)}
            aria-label={expanded ? `Collapse diff for ${file.path}` : `Expand diff for ${file.path}`}
            aria-expanded={expanded}
            className={cn(
              'vlm-composer-diff-toggle',
              expanded && 'is-open'
            )}
          >
            <ChevronRight
              size={9}
              className={cn('transition-transform duration-150', expanded && 'rotate-90')}
            />
            diff
          </button>
        )}
      </div>

      {/* Diff viewer — Monaco side-by-side */}
      {isEditable && expanded && (
        <div className="vlm-composer-diff-pane">
          <DiffEditor
            height="100%"
            language={lang}
            original={file.action === 'modify' ? '' : ''}
            modified={file.proposed}
            theme="vs-dark"
            options={DIFF_OPTIONS}
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* StepSection                                                          */
/* ------------------------------------------------------------------ */

function StepSection({
  step,
  stepIdx,
  active,
  checkedPaths,
  onToggleCheck,
  stepRef
}: {
  step: ComposerStep;
  stepIdx: number;
  active: boolean;
  checkedPaths: Set<string>;
  onToggleCheck: (path: string) => void;
  stepRef: (el: HTMLDivElement | null) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);

  const checkedInStep = step.files.filter((f) => checkedPaths.has(f.path)).length;

  return (
    <div
      ref={stepRef}
      className={cn('vlm-composer-step', active && 'is-active')}
    >
      {/* Step header — collapsible */}
      <button
        type="button"
        onClick={() => setCollapsed((s) => !s)}
        aria-label={collapsed ? `Expand step: ${step.title}` : `Collapse step: ${step.title}`}
        aria-expanded={!collapsed}
        className="vlm-composer-step-header"
      >
        {/* Step sigil */}
        <span className="vlm-composer-step-sigil">
          {stepIdx + 1}
        </span>

        {/* Title */}
        <span className="flex-1 text-left font-mono text-[12.5px] font-medium text-[var(--text-primary)] leading-snug">
          {step.title}
        </span>

        {/* Status + file count */}
        <StatusDot checked={checkedInStep} fileCount={step.files.length} />
        <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
          {step.files.length} file{step.files.length !== 1 ? 's' : ''}
        </span>

        {/* Chevron */}
        <ChevronDown
          size={12}
          className={cn(
            'text-[var(--text-muted)] transition-transform duration-200 shrink-0',
            collapsed && '-rotate-90'
          )}
        />
      </button>

      {/* Collapsible body */}
      {!collapsed && (
        <>
          {/* Step description */}
          {step.description && (
            <div className="px-4 py-2.5 border-b border-[var(--border-faint)]">
              <div className="vlm-composer-md text-[12px] leading-relaxed text-[var(--text-secondary)]">
                <ReactMarkdown>{step.description}</ReactMarkdown>
              </div>
            </div>
          )}

          {/* File rows */}
          {step.files.length > 0 ? (
            step.files.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                checked={checkedPaths.has(file.path)}
                onToggleCheck={onToggleCheck}
              />
            ))
          ) : (
            <div className="px-4 py-3 font-mono text-[11px] text-[var(--text-muted)]">
              No file changes in this step.
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* EmptyState                                                           */
/* ------------------------------------------------------------------ */

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12">
      <Layers size={20} className="text-[var(--text-muted)]" />
      <p className="font-mono text-[11.5px] text-[var(--text-muted)] text-center leading-relaxed">
        {message}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ComposerOverlay                                                      */
/* ------------------------------------------------------------------ */

export function ComposerOverlay() {
  const [active, setActive] = useState<ActiveRequest | null>(null);
  const [entering, setEntering] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // Subscribe to incoming requests.
  useEffect(() => {
    const unsub = window.api.composer.onRequest(({ id, plan }: ComposerRequestPayload) => {
      const allPaths = new Set<string>(
        plan.steps.flatMap((s: ComposerStep) => s.files.map((f: ComposerFileChange) => f.path))
      );
      setCheckedPaths(allPaths);
      setActiveStepIdx(0);
      setActive({ id, plan });
      requestAnimationFrame(() => setEntering(true));
    });
    return unsub;
  }, []);

  const dismiss = useCallback(() => {
    setEntering(false);
    setTimeout(() => setActive(null), 200);
  }, []);

  const handleReject = useCallback(() => {
    if (!active) return;
    window.api.composer.respond({ id: active.id, decision: { kind: 'reject' } });
    dismiss();
  }, [active, dismiss]);

  const handleApplyAll = useCallback(() => {
    if (!active) return;
    window.api.composer.respond({ id: active.id, decision: { kind: 'apply' } });
    dismiss();
  }, [active, dismiss]);

  const handleApplySelected = useCallback(() => {
    if (!active) return;
    window.api.composer.respond({
      id: active.id,
      decision: { kind: 'apply-selected', acceptedFilePaths: [...checkedPaths] }
    });
    dismiss();
  }, [active, checkedPaths, dismiss]);

  const toggleCheck = useCallback((filePath: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) {
        next.delete(filePath);
      } else {
        next.add(filePath);
      }
      return next;
    });
  }, []);

  // ESC → reject.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); handleReject(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, handleReject]);

  // Step nav: scroll main body to the step section.
  const scrollToStep = useCallback((idx: number) => {
    setActiveStepIdx(idx);
    const el = stepRefs.current[idx];
    if (el && bodyRef.current) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  if (!active) return null;

  const { plan } = active;
  const allFiles = plan.steps.flatMap((s) => s.files);
  const checkedCount = [...checkedPaths].filter((p) =>
    allFiles.some((f) => f.path === p)
  ).length;
  const totalCount = allFiles.length;
  const allChecked = checkedCount === totalCount;
  const noneChecked = checkedCount === 0;
  const hasFiles = totalCount > 0;

  return (
    <div
      className={cn(
        'vlm-composer-overlay',
        'fixed inset-0 z-[60] flex items-center justify-center',
        'transition-opacity duration-200',
        entering ? 'opacity-100' : 'opacity-0'
      )}
      style={{ background: 'rgba(0,0,0,0.80)', backdropFilter: 'blur(16px) saturate(0.45)' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className={cn(
          'vlm-composer-shell vlm-surface-card flex flex-col',
          'transition-transform duration-200 ease-[var(--ease-spring)]',
          entering ? 'translate-y-0' : 'translate-y-4'
        )}
      >
        {/* ──────────────────────── Header */}
        <header className="flex shrink-0 items-center gap-2.5 border-b border-[var(--border-faint)] px-4 py-3">
          {/* Spinner / status icon */}
          <span className="vlm-composer-header-icon">
            <Loader2 size={11} className="animate-spin text-[var(--text-muted)]" />
          </span>

          {/* Wordmark */}
          <span className="vlm-mono-caps text-[9px]">Composer</span>

          <span className="h-3 w-px bg-[var(--border-strong)] shrink-0" />

          {/* Plan title */}
          <span className="flex-1 truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)] leading-none">
            {plan.title}
          </span>

          {/* Step + file count chip */}
          <span className="vlm-composer-count-chip">
            {plan.steps.length} step{plan.steps.length !== 1 ? 's' : ''}
            <span className="vlm-composer-count-sep" />
            {totalCount} file{totalCount !== 1 ? 's' : ''}
          </span>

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

        {/* ──────────────────────── Body (3-column) */}
        <div className="flex min-h-0 flex-1">

          {/* Left: plan summary */}
          <aside className="vlm-composer-spec shrink-0 flex flex-col border-r border-[var(--border-faint)] w-[256px]">
            <div className="px-4 py-2.5 border-b border-[var(--border-faint)] flex items-center gap-1.5">
              <span className="vlm-mono-caps text-[9px]">Plan</span>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3">
              {plan.summary ? (
                <div className="vlm-composer-md text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  <ReactMarkdown>{plan.summary}</ReactMarkdown>
                </div>
              ) : (
                <p className="font-mono text-[11px] text-[var(--text-muted)] italic">
                  No summary provided.
                </p>
              )}
            </div>
          </aside>

          {/* Center: step index rail */}
          <nav className="shrink-0 flex flex-col border-r border-[var(--border-faint)] w-[172px]">
            <div className="px-3 py-2.5 border-b border-[var(--border-faint)] flex items-center gap-1.5">
              <span className="vlm-mono-caps text-[9px]">Steps</span>
              <span className="ml-auto vlm-composer-step-count-badge">
                {plan.steps.length}
              </span>
            </div>
            <ul className="flex-1 overflow-y-auto py-1">
              {plan.steps.map((step, idx) => {
                const checkedInStep = step.files.filter((f) => checkedPaths.has(f.path)).length;
                const isActive = idx === activeStepIdx;
                return (
                  <li key={step.step}>
                    <button
                      type="button"
                      onClick={() => scrollToStep(idx)}
                      className={cn(
                        'vlm-composer-nav-item',
                        isActive && 'is-active'
                      )}
                    >
                      <span className="vlm-composer-nav-sigil">{step.step}</span>
                      <span className="flex-1 text-left text-[11px] leading-snug">{step.title}</span>
                      <StatusDot checked={checkedInStep} fileCount={step.files.length} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Right: step content + diffs */}
          <div
            ref={bodyRef}
            className="flex-1 min-w-0 overflow-y-auto"
          >
            {hasFiles ? (
              plan.steps.map((step, idx) => (
                <StepSection
                  key={step.step}
                  step={step}
                  stepIdx={idx}
                  active={idx === activeStepIdx}
                  checkedPaths={checkedPaths}
                  onToggleCheck={toggleCheck}
                  stepRef={(el) => { stepRefs.current[idx] = el; }}
                />
              ))
            ) : (
              <EmptyState message="This plan has no file changes." />
            )}
          </div>
        </div>

        {/* ──────────────────────── Footer */}
        <footer className="vlm-composer-footer">
          {/* Selection summary */}
          <span className="mr-auto font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
            {checkedCount} / {totalCount} file{totalCount !== 1 ? 's' : ''} selected
          </span>

          {/* Reject */}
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

          {/* Apply Selected — only when partial selection */}
          {!allChecked && !noneChecked && (
            <button
              type="button"
              onClick={handleApplySelected}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors duration-120',
                'border border-[var(--border-default)] text-[var(--text-secondary)]',
                'hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]',
                'focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2'
              )}
            >
              Apply Selected
              <span className="vlm-composer-btn-count">{checkedCount}</span>
            </button>
          )}

          {/* Apply All — primary CTA */}
          <button
            type="button"
            onClick={handleApplyAll}
            autoFocus
            disabled={!hasFiles}
            className="vlm-cta focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--text-primary)] focus-visible:outline-offset-2"
          >
            Apply All
          </button>
        </footer>
      </div>
    </div>
  );
}
