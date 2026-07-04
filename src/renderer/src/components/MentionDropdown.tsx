import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { getMentionHistory, recordMentionInsertion } from '@/lib/mention-history';
import { Popover } from './Popover';

/** Keyboard nav API surfaced to ChatInput via navRef. */
export interface MentionDropdownNav {
  navigate(dir: 1 | -1): void;
  confirm(): void;
}

interface FileItem {
  path: string;
  name: string;
}

/** Special sentinel — selected when the user picks the @codebase row. */
export const CODEBASE_MENTION = '@codebase' as const;

interface Props {
  open: boolean;
  query: string;
  anchorEl: HTMLElement | null;
  onSelect(file: FileItem | typeof CODEBASE_MENTION): void;
  onOpenChange(open: boolean): void;
  navRef: MutableRefObject<MentionDropdownNav | null>;
}

/**
 * Fuzzy-filters a file list by the query string.
 * Ranks items where the query appears as a contiguous substring in the name
 * above those where it only matches in the full path.
 */
function fuzzyMatchFiles(query: string, files: FileItem[]): FileItem[] {
  if (!query) return files.slice(0, 80);
  const lower = query.toLowerCase();
  const nameHits: FileItem[] = [];
  const pathHits: FileItem[] = [];
  for (const f of files) {
    if (f.name.toLowerCase().includes(lower)) {
      nameHits.push(f);
    } else if (f.path.toLowerCase().includes(lower)) {
      pathHits.push(f);
    }
  }
  return [...nameHits, ...pathHits].slice(0, 80);
}

/**
 * `@`-mention file autocomplete — mirrors SlashDropdown in layout and
 * keyboard contract. Opens above the ChatInput when the user types `@`
 * and narrows results as they keep typing.
 *
 * Index 0 is always the special `@codebase` row (shown when query is empty
 * or starts with "codebase"). File results follow at index 1+.
 */
/** Query must be at least this long before a semantic lookup fires — shorter
 *  strings are filename-prefix intent, and embedding them wastes an API call. */
const SEMANTIC_MIN_QUERY = 3;
/** Debounce before hitting the embedder so a fast typist doesn't fan out one
 *  embed request per keystroke. */
const SEMANTIC_DEBOUNCE_MS = 300;

export function MentionDropdown({
  open,
  query,
  anchorEl,
  onSelect,
  onOpenChange,
  navRef
}: Props) {
  const [allFiles, setAllFiles] = useState<FileItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  // Semantic matches from the vector index — only populated when indexing is
  // configured AND the query is a meaningful phrase. Empty otherwise, so the
  // dropdown degrades to pure filename matching with no extra UI.
  const [semanticFiles, setSemanticFiles] = useState<FileItem[]>([]);
  const [semanticAvailable, setSemanticAvailable] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // Show @codebase row when query is empty or the partial matches "codebase".
  const showCodebaseRow = 'codebase'.startsWith(query.toLowerCase()) || query === '';

  // Fetch file list once when the dropdown first opens, and learn whether the
  // semantic index has any content (gates the embed calls below).
  useEffect(() => {
    if (!open) return;
    void window.api.workspace.getAllFiles().then((files) => {
      setAllFiles(files);
    });
    void window.api.index
      .getStatus()
      .then((s) => setSemanticAvailable(s.count > 0))
      .catch(() => setSemanticAvailable(false));
  }, [open]);

  // Memoize the fuzzy filter — without this it ran on EVERY parent render
  // (and ChatInput re-renders on every keystroke), scanning every file in
  // the workspace each time. Now only re-runs when query / file list changes.
  //
  // Recent-mentions boost: when there's no query (or a 1-char one), promote
  // files the user has mentioned recently (localStorage history) to the top
  // of the list. Typed queries bypass the boost so explicit search beats
  // inferred recency.
  const fileMatches = useMemo(() => {
    const base = fuzzyMatchFiles(query, allFiles);
    if (query.trim().length > 1) return base;
    const history = getMentionHistory();
    if (history.length === 0) return base;
    const byPath = new Map(base.map((f) => [f.path, f]));
    const recent: typeof base = [];
    for (const p of history) {
      const f = byPath.get(p);
      if (f) {
        recent.push(f);
        byPath.delete(p);
      }
    }
    if (recent.length === 0) return base;
    return [...recent, ...base.filter((f) => byPath.has(f.path))];
  }, [query, allFiles]);

  // Track which rows came from history for the recent badge.
  const recentPaths = useMemo(() => new Set(getMentionHistory()), [open]);

  // Semantic lookup — debounced, gated on a configured non-empty index and a
  // meaningful query length. A stale-guard drops out-of-order responses so a
  // slow embed for an old query can't overwrite a newer one. Fails soft to [].
  useEffect(() => {
    const q = query.trim();
    if (!open || !semanticAvailable || q.length < SEMANTIC_MIN_QUERY) {
      setSemanticFiles([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void window.api.index
        .search(q, 8)
        .then((paths) => {
          if (cancelled) return;
          setSemanticFiles(
            paths.map((p) => ({ path: p, name: p.split('/').pop() ?? p }))
          );
        })
        .catch(() => {
          if (!cancelled) setSemanticFiles([]);
        });
    }, SEMANTIC_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, semanticAvailable, query]);

  // Drop semantic hits already shown as filename matches — render-time so the
  // fetch effect stays independent of the (per-keystroke) fileMatches identity.
  const semanticShown = useMemo(() => {
    if (semanticFiles.length === 0) return [];
    const shown = new Set(fileMatches.map((f) => f.path));
    return semanticFiles.filter((f) => !shown.has(f.path));
  }, [semanticFiles, fileMatches]);

  // Total navigable rows: optional @codebase row + file matches + semantic.
  const totalRows = (showCodebaseRow ? 1 : 0) + fileMatches.length + semanticShown.length;
  // File rows start at this list index; semantic rows follow the file rows.
  const fileOffset = showCodebaseRow ? 1 : 0;
  const semanticOffset = fileOffset + fileMatches.length;

  // Reset highlight on query / open change.
  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Scroll highlighted row into view.
  useEffect(() => {
    if (!listRef.current) return;
    const active = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Keep navRef in sync.
  useEffect(() => {
    if (!open) {
      navRef.current = null;
      return;
    }
    navRef.current = {
      navigate(dir) {
        setActiveIndex((i) => {
          const next = i + dir;
          if (next < 0) return Math.max(0, totalRows - 1);
          if (next >= totalRows) return 0;
          return next;
        });
      },
      confirm() {
        if (showCodebaseRow && activeIndex === 0) {
          onSelect(CODEBASE_MENTION);
          return;
        }
        const file =
          activeIndex < semanticOffset
            ? fileMatches[activeIndex - fileOffset]
            : semanticShown[activeIndex - semanticOffset];
        if (file) { recordMentionInsertion(file.path); onSelect(file); }
      }
    };
  }, [open, fileMatches, semanticShown, fileOffset, semanticOffset, showCodebaseRow, totalRows, activeIndex, navRef, onSelect]);

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorEl={anchorEl}
      side="top"
      align="start"
      width={360}
      maxHeight={300}
    >
      {/* Same gate as SlashDropdown: Popover keeps children mounted even when
         closed, so build the file-row list only while open — otherwise every
         composer keystroke rebuilt the whole list JSX. */}
      {open && (
      <div aria-label={t('mention.aria')}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-3 py-1.5">
          <span className="vlm-mono-caps text-[9.5px]">{t('mention.title')}</span>
          <span className="vlm-mono-caps text-[9.5px]">{totalRows}</span>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label={t('mention.optionsAria')}
          className="flex-1 overflow-y-auto py-1"
        >
          {/* @codebase special row — always first when visible */}
          {showCodebaseRow && (
            <button
              type="button"
              role="option"
              aria-selected={activeIndex === 0}
              data-active={activeIndex === 0}
              onMouseEnter={() => setActiveIndex(0)}
              onClick={() => onSelect(CODEBASE_MENTION)}
              className={cn(
                'relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                'hover:bg-bg-elevated focus:outline-none',
                activeIndex === 0 && 'bg-bg-elevated'
              )}
            >
              {activeIndex === 0 && (
                <span
                  aria-hidden
                  className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                  style={{
                    background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                    boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                  }}
                />
              )}
              <span
                className={cn(
                  'font-mono text-[12.5px] font-medium',
                  activeIndex === 0 ? 'text-text-primary' : 'text-text-secondary'
                )}
              >
                @codebase
              </span>
              <span className="truncate text-[11px] leading-snug text-text-tertiary">
                {t('mention.codebaseDesc')}
              </span>
            </button>
          )}

          {/* File list */}
          {allFiles.length === 0 && open && !showCodebaseRow && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              {t('mention.loading')}
            </div>
          )}
          {allFiles.length > 0 && fileMatches.length === 0 && !showCodebaseRow && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              {t('quickfile.noMatch', { query })}
            </div>
          )}
          {fileMatches.map((file, i) => {
            const rowIdx = fileOffset + i;
            return (
              <button
                key={file.path}
                type="button"
                role="option"
                aria-selected={rowIdx === activeIndex}
                data-active={rowIdx === activeIndex}
                onMouseEnter={() => setActiveIndex(rowIdx)}
                onClick={() => { recordMentionInsertion(file.path); onSelect(file); }}
                className={cn(
                  'relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                  'hover:bg-bg-elevated focus:outline-none',
                  rowIdx === activeIndex && 'bg-bg-elevated'
                )}
              >
                {rowIdx === activeIndex && (
                  <span
                    aria-hidden
                    className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                    style={{
                      background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                      boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                    }}
                  />
                )}
                <span className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'font-mono text-[12.5px] font-medium',
                      rowIdx === activeIndex ? 'text-text-primary' : 'text-text-secondary'
                    )}
                  >
                    {file.name}
                  </span>
                  {recentPaths.has(file.path) && (!query.trim() || query.trim().length <= 1) && (
                    <span className="vlm-mono-caps text-[9px] !tracking-[0.08em] !text-text-muted">{t('slash.recent')}</span>
                  )}
                </span>
                <span className="truncate text-[11px] leading-snug text-text-tertiary">
                  {file.path}
                </span>
              </button>
            );
          })}

          {/* Semantic matches — files the index judged relevant to the query's
             meaning, that filename matching didn't already surface. */}
          {semanticShown.length > 0 && (
            <div className="mt-1 border-t border-border-faint px-3 pb-1 pt-1.5">
              <span className="vlm-mono-caps text-[9px]">{t('mention.semanticSection')}</span>
            </div>
          )}
          {semanticShown.map((file, i) => {
            const rowIdx = semanticOffset + i;
            return (
              <button
                key={`sem:${file.path}`}
                type="button"
                role="option"
                aria-selected={rowIdx === activeIndex}
                data-active={rowIdx === activeIndex}
                onMouseEnter={() => setActiveIndex(rowIdx)}
                onClick={() => { recordMentionInsertion(file.path); onSelect(file); }}
                className={cn(
                  'relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                  'hover:bg-bg-elevated focus:outline-none',
                  rowIdx === activeIndex && 'bg-bg-elevated'
                )}
              >
                {rowIdx === activeIndex && (
                  <span
                    aria-hidden
                    className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                    style={{
                      background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                      boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                    }}
                  />
                )}
                <span
                  className={cn(
                    'font-mono text-[12.5px] font-medium',
                    rowIdx === activeIndex ? 'text-text-primary' : 'text-text-secondary'
                  )}
                >
                  {file.name}
                </span>
                <span className="truncate text-[11px] leading-snug text-text-tertiary">
                  {file.path}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      )}
    </Popover>
  );
}
