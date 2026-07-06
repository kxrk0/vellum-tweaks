/**
 * ContextInspectorOverlay — right-side drawer revealing what's actually
 * consuming the model's context window. The transparency surface that no
 * other IDE exposes. Categories collapse/expand; per-row controls (mute,
 * preview, summarise) appear on hover.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  HelpCircle,
  X,
  Zap
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { useContextStore } from '@/stores/context';
import type { ContextCategory, ContextSection } from '@shared/types';
import { t, type TranslationKey } from '@/i18n';

/* ─────────────────────────────────────────────────────────────────────────
   Category metadata
   ───────────────────────────────────────────────────────────────────────── */

const CATEGORY_ORDER: ContextCategory[] = [
  'system',
  'claudemd',
  'files',
  'tools',
  'turns',
  'memory'
];

const CATEGORY_LABEL: Record<ContextCategory, TranslationKey> = {
  system:   'ctxins.catSystem',
  claudemd: 'ctxins.catClaudemd',
  files:    'ctxins.catFiles',
  tools:    'ctxins.catTools',
  turns:    'ctxins.catTurns',
  memory:   'ctxins.catMemory'
};

/* ─────────────────────────────────────────────────────────────────────────
   Token bar colours — mirrors TokenMeter palette logic
   ───────────────────────────────────────────────────────────────────────── */

function tokenBarColor(pct: number): string {
  if (pct >= 0.9) return 'var(--danger)';
  if (pct >= 0.75) return 'var(--warning)';
  return 'color-mix(in srgb, var(--accent) 55%, transparent)';
}

/* ─────────────────────────────────────────────────────────────────────────
   Format helpers
   ───────────────────────────────────────────────────────────────────────── */

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)    return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function fmtTokensFull(n: number): string {
  return n.toLocaleString();
}

/* ─────────────────────────────────────────────────────────────────────────
   Section row
   ───────────────────────────────────────────────────────────────────────── */

function SectionRow({ section }: { section: ContextSection }) {
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const { expandedSections, setExpandedSection } = useContextStore();
  const hasChildren = !!section.children?.length;
  const isExpanded = expandedSections[section.id] ?? false;

  // Decay-based row opacity: 0.5 (fully decayed) → 1.0 (fresh).
  const rowOpacity =
    section.decayWeight !== undefined
      ? 0.5 + 0.5 * section.decayWeight
      : 1;

  const handleMuteToggle = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      window.api.context.setSectionMuted(section.id, !section.muted);
    },
    [section.id, section.muted]
  );

  const handlePreviewToggle = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setPreviewExpanded((v) => !v);
    },
    []
  );

  const handleExpandToggle = useCallback(() => {
    if (hasChildren) setExpandedSection(section.id, !isExpanded);
  }, [hasChildren, isExpanded, section.id, setExpandedSection]);

  return (
    <>
      <div
        className={cn(
          'vlm-ctx-row group relative flex flex-col px-5 py-2.5',
          'cursor-default select-none transition-colors duration-100',
          'hover:bg-[var(--bg-elevated)]',
          section.muted && 'is-muted'
        )}
        style={{ opacity: rowOpacity }}
        onClick={hasChildren ? handleExpandToggle : undefined}
      >
        {/* Main row */}
        <div className="flex items-baseline gap-2">
          {/* Expand chevron for children */}
          {hasChildren ? (
            <span className="shrink-0 text-[var(--text-muted)] transition-transform duration-150"
              style={{ transform: isExpanded ? 'rotate(90deg)' : 'none' }}>
              <ChevronRight size={11} />
            </span>
          ) : (
            <span className="w-[11px] shrink-0" />
          )}

          {/* Label */}
          <span
            className={cn(
              'flex-1 truncate text-[13.5px] leading-snug text-[var(--text-primary)]',
              'transition-all duration-100',
              section.muted && 'line-through text-[var(--text-tertiary)]'
            )}
            title={section.label}
          >
            {section.label}
          </span>

          {/* Reason tooltip icon — shown when reason is present */}
          {section.reason && (
            <span
              className="shrink-0 text-[var(--text-muted)] ml-1 cursor-help"
              title={section.reason}
            >
              <HelpCircle size={10} />
            </span>
          )}

          {/* Token count — always tabular, muted */}
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)] ml-2">
            {fmtTokens(section.tokens)}
          </span>

          {/* Hover controls */}
          <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-100 group-hover:opacity-100 ml-1">
            {/* Mute toggle */}
            <button
              type="button"
              aria-label={section.muted ? t('ctxins.unmute') : t('ctxins.mute')}
              onClick={handleMuteToggle}
              className={cn(
                'grid h-5 w-5 place-items-center rounded',
                'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
                'hover:bg-[var(--bg-overlay)] transition-colors duration-100'
              )}
            >
              {section.muted
                ? <Eye size={11} />
                : <EyeOff size={11} />}
            </button>

            {/* Preview toggle — only when section has a preview string */}
            {section.preview && (
              <button
                type="button"
                aria-label={previewExpanded ? t('ctxins.collapsePreview') : t('ctxins.expandPreview')}
                onClick={handlePreviewToggle}
                className={cn(
                  'grid h-5 w-5 place-items-center rounded',
                  'transition-colors duration-100',
                  previewExpanded
                    ? 'bg-[var(--bg-overlay)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-overlay)]'
                )}
              >
                <FileText size={11} />
              </button>
            )}

            {/* Summarise — Phase 5, disabled */}
            <button
              type="button"
              disabled
              title={t('ctxins.comingPhase5')}
              aria-label={t('ctxins.summarise')}
              className="grid h-5 w-5 place-items-center rounded text-[var(--text-muted)] opacity-40 cursor-not-allowed"
            >
              <Zap size={11} />
            </button>
          </div>
        </div>

        {/* Inline preview line */}
        {section.preview && !previewExpanded && (
          <p className="mt-0.5 pl-[19px] truncate text-[11.5px] italic leading-snug text-[var(--text-tertiary)]"
            style={{ fontFamily: "'Newsreader Variable', Georgia, serif" }}>
            {section.preview}
          </p>
        )}

        {/* Expanded preview block */}
        {previewExpanded && section.preview && (
          <div
            className={cn(
              'mt-1.5 pl-[19px] pr-1',
              'rounded border border-[var(--border-faint)] bg-[var(--bg-elevated)]',
              'p-2 ml-[19px]'
            )}
          >
            <p
              className="whitespace-pre-wrap break-words text-[11.5px] italic leading-relaxed text-[var(--text-secondary)]"
              style={{ fontFamily: "'Newsreader Variable', Georgia, serif" }}
            >
              {section.preview}
            </p>
          </div>
        )}
      </div>

      {/* Children */}
      {hasChildren && isExpanded && (
        <div className="border-l border-[var(--border-faint)] ml-[29px]">
          {section.children!.map((child: ContextSection) => (
            <SectionRow key={child.id} section={child} />
          ))}
        </div>
      )}
    </>
  );
}

/* ─────────────────────────────────────────────────────────────────────────
   Category group
   ───────────────────────────────────────────────────────────────────────── */

function CategoryGroup({
  category,
  sections
}: {
  category: ContextCategory;
  sections: ContextSection[];
}) {
  const { expandedCategories, setExpandedCategory } = useContextStore();
  const isExpanded = expandedCategories[category];
  const totalTokens = sections.reduce((sum, s) => sum + s.tokens, 0);

  const toggle = useCallback(() => {
    setExpandedCategory(category, !isExpanded);
  }, [category, isExpanded, setExpandedCategory]);

  const isEmpty = sections.length === 0;

  return (
    <div>
      {/* Category header */}
      <button
        type="button"
        onClick={toggle}
        className={cn(
          'group flex h-9 w-full items-center gap-2 px-5',
          'text-left transition-colors duration-100',
          'hover:bg-[var(--bg-elevated)]'
        )}
      >
        <span
          className="shrink-0 text-[var(--text-muted)] transition-transform duration-200"
          style={{ transform: isExpanded ? 'rotate(90deg)' : 'none' }}
        >
          <ChevronRight size={12} />
        </span>
        <span className="vlm-mono-caps flex-1 !text-[var(--text-tertiary)]">
          {t(CATEGORY_LABEL[category])}
        </span>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
          {fmtTokens(totalTokens)}
        </span>
      </button>

      {/* Expanded body */}
      <div
        className={cn(
          'vlm-cot-collapse overflow-hidden',
          isExpanded && 'is-open'
        )}
      >
        <div>
          {isEmpty ? (
            <p className="px-5 py-2 text-[11.5px] italic text-[var(--text-muted)]"
              style={{ fontFamily: "'Newsreader Variable', Georgia, serif" }}>
              {category === 'memory'
                ? t('ctxins.emptyMemory')
                : t('ctxins.empty')}
            </p>
          ) : (
            sections.map((s) => <SectionRow key={s.id} section={s} />)
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────
   Main overlay
   ───────────────────────────────────────────────────────────────────────── */

export function ContextInspectorOverlay() {
  const contextInspectorOpen = useChat((s) => s.contextInspectorOpen);
  const setContextInspectorOpen = useChat((s) => s.setContextInspectorOpen);
  const tokenUsage = useChat((s) => s.tokenUsage);
  const provider = useChat((s) => s.provider);
  const model = useChat((s) => s.model);

  const {
    compactProgress,
    lastCompactResult,
    focusInput,
    setCompactProgress,
    setLastCompactResult,
    setFocusInput
  } = useContextStore();

  // Drawer slide animation — we track a "visible" bool separately from
  // "open" so the exit animation can run before DOM removal.
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (contextInspectorOpen) {
      setMounted(true);
      requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
    } else {
      setVisible(false);
      // Wait for exit transition (320ms) before unmounting.
      const t = setTimeout(() => setMounted(false), 340);
      return () => clearTimeout(t);
    }
  }, [contextInspectorOpen]);

  // Subscribe to compact progress + done events while mounted.
  useEffect(() => {
    if (!mounted) return;
    const unsubProgress = window.api.context.onCompactProgress((p) => {
      setCompactProgress(p);
    });
    const unsubDone = window.api.context.onCompactDone((r) => {
      setLastCompactResult(r);
      setCompactProgress(null);
    });
    return () => {
      unsubProgress();
      unsubDone();
    };
  }, [mounted, setCompactProgress, setLastCompactResult]);

  // ESC key closes the panel.
  useEffect(() => {
    if (!contextInspectorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setContextInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contextInspectorOpen, setContextInspectorOpen]);

  const handleCompact = useCallback(async () => {
    if (compactProgress && compactProgress.stage !== 'done') return;
    try {
      const result = await window.api.context.compactNow({
        focus: focusInput.trim() || undefined,
        reason: 'manual'
      });
      setLastCompactResult(result);
    } catch {
      // Compact errors surface via toast in main — no need to handle here.
    }
  }, [compactProgress, focusInput, setLastCompactResult]);

  if (!mounted) return null;

  const pct = tokenUsage ? tokenUsage.current / tokenUsage.max : 0;
  const barColor = tokenBarColor(pct);
  const isCompacting = !!compactProgress && compactProgress.stage !== 'done';

  // Group sections by category
  const sectionsByCategory: Record<ContextCategory, ContextSection[]> = {
    system: [], claudemd: [], files: [], tools: [], turns: [], memory: []
  };
  if (tokenUsage) {
    for (const s of tokenUsage.sections) {
      const bucket = sectionsByCategory[s.category];
      if (bucket) bucket.push(s);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          'fixed inset-0 z-40 bg-[var(--bg-base)]/40 backdrop-blur-sm',
          'transition-opacity duration-320',
          visible ? 'opacity-100' : 'opacity-0'
        )}
        style={{ transition: 'opacity 320ms var(--ease-out-soft)' }}
        onClick={() => setContextInspectorOpen(false)}
        aria-hidden="true"
      />

      {/* Drawer */}
      <aside
        role="complementary"
        aria-label={t('ctxins.title')}
        className={cn(
          'vlm-ctx-drawer',
          'fixed right-0 top-0 bottom-0 z-50 w-[480px]',
          'flex flex-col',
          'bg-[var(--bg-base)] border-l border-[var(--border-default)]',
          'shadow-[-32px_0_80px_-16px_rgba(0,0,0,0.65)]'
        )}
        style={{
          transform: visible ? 'translateX(0)' : 'translateX(100%)',
          transition: 'transform 320ms var(--ease-spring)'
        }}
      >
        {/* ── Header ──────────────────────────────────────────────── */}
        <header className="shrink-0 border-b border-[var(--border-faint)]">
          {/* Title row */}
          <div className="flex h-12 items-center gap-2 px-5">
            <span className="vlm-mono-caps flex-1">{t('ctxins.title')}</span>
            <button
              type="button"
              aria-label={t('ctxins.close')}
              onClick={() => setContextInspectorOpen(false)}
              className={cn(
                'grid h-7 w-7 place-items-center rounded',
                'text-[var(--text-tertiary)] transition-colors duration-100',
                'hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
              )}
            >
              <X size={14} />
            </button>
          </div>

          {/* Token count subline */}
          <div className="flex items-baseline justify-between px-5 pb-2">
            <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
              {tokenUsage
                ? t('ctxins.tokensLine', { cur: fmtTokensFull(tokenUsage.current), max: fmtTokensFull(tokenUsage.max), pct: Math.round(pct * 100) })
                : t('ctxins.tokensEmpty')}
            </span>
            <span className="ml-4 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
              {provider} · {model}
            </span>
          </div>

          {/* Token bar — 3px tall */}
          <div className="vlm-ctx-bar mx-5 mb-3 h-[3px] overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(pct * 100, 100)}%`,
                background: barColor,
                boxShadow: pct >= 0.75 ? `0 0 6px ${barColor}` : undefined
              }}
            />
          </div>

          {/* Last compact result notice */}
          {lastCompactResult && (
            <div className="mx-5 mb-2.5 rounded border border-[var(--border-faint)] bg-[var(--bg-elevated)] px-3 py-1.5">
              <span className="font-mono text-[10.5px] text-[var(--text-tertiary)]">
                {t('ctxins.lastCompact', {
                  before: fmtTokensFull(lastCompactResult.beforeTokens),
                  after: fmtTokensFull(lastCompactResult.afterTokens),
                  turns: lastCompactResult.preservedTurns,
                  dur: lastCompactResult.durationMs < 1000
                    ? `${lastCompactResult.durationMs}ms`
                    : `${(lastCompactResult.durationMs / 1000).toFixed(1)}s`,
                })}
              </span>
            </div>
          )}
        </header>

        {/* ── Body — scrollable categories ────────────────────────── */}
        <div
          className="flex-1 overflow-y-auto"
          style={{ scrollbarWidth: 'thin', scrollbarColor: 'var(--border-default) transparent' }}
        >
          {CATEGORY_ORDER.map((cat) => (
            <CategoryGroup
              key={cat}
              category={cat}
              sections={sectionsByCategory[cat] ?? []}
            />
          ))}
        </div>

        {/* ── Footer — compact controls ────────────────────────────── */}
        <footer className="shrink-0 border-t border-[var(--border-faint)] p-4">
          {/* Compact progress bar — only visible while compacting */}
          {isCompacting && compactProgress && (
            <div className="mb-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="vlm-mono-caps !text-[var(--text-tertiary)]">
                  {compactProgress.label}
                </span>
                <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  {compactProgress.percent}%
                </span>
              </div>
              <div className="h-[3px] overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                <div
                  className="h-full rounded-full bg-[var(--success)] transition-all duration-300"
                  style={{ width: `${compactProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Focus directive input */}
          <div className="mb-2.5">
            <div
              className="vlm-surface-card flex h-8 items-center overflow-hidden"
              style={{ borderRadius: '8px' }}
            >
              <input
                ref={inputRef}
                type="text"
                value={focusInput}
                onChange={(e) => setFocusInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isCompacting) handleCompact();
                }}
                placeholder={t('ctxins.focusPlaceholder')}
                className={cn(
                  'flex-1 bg-transparent px-3 text-[12.5px] text-[var(--text-primary)]',
                  'outline-none placeholder:text-[var(--text-muted)]',
                  'font-[Geist_Variable,ui-sans-serif,system-ui,sans-serif]'
                )}
                disabled={isCompacting}
              />
            </div>
          </div>

          {/* Compact now button */}
          <button
            type="button"
            onClick={handleCompact}
            disabled={isCompacting}
            className="vlm-cta w-full justify-center"
          >
            {isCompacting ? (compactProgress?.label ?? t('ctxins.compacting')) : t('ctxins.compactNow')}
          </button>

          {/* Keyboard hint */}
          <p className="mt-2 text-center vlm-mono-caps !text-[var(--text-muted)] !text-[9.5px]">
            {t('ctxins.orPrefix')}{' '}
            <code className="font-mono">
              /compact{focusInput.trim() ? ` ${focusInput.trim()}` : ''}
            </code>{' '}
            {t('ctxins.inChat')}
          </p>
        </footer>
      </aside>
    </>
  );
}
