import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type MutableRefObject
} from 'react';
import { FileText, Telescope, Terminal, GitBranch, AlertTriangle, BookText, Package } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { getMentionHistory, recordMentionInsertion } from '@/lib/mention-history';
import { Popover } from './Popover';

/** Parent directory of a workspace-relative path, '' at the root. Shown as the
 *  quiet secondary label so a row reads `dna.json  .vellum` — the basename
 *  identifies, the dir disambiguates, with no redundant full-path repeat. */
function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

/**
 * One mention row — a single compact line: icon + monospace label + a quiet
 * secondary meta (parent dir, or the @codebase description). The active row is
 * a soft full-width pill rather than an edge accent bar, so the list reads as
 * one calm column.
 */
function MentionRow({
  icon: Icon,
  label,
  meta,
  active,
  onMouseEnter,
  onClick
}: {
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  label: string;
  meta?: string;
  active: boolean;
  onMouseEnter: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      data-active={active}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left',
        'transition-colors duration-150 ease-[var(--ease-out-soft)] focus:outline-none',
        active ? 'bg-bg-elevated' : 'hover:bg-bg-elevated/60',
        'relative'
      )}
    >
      {/* Active edge marker — same ink line as the slash dropdown; the two
          popovers open in the same spot and must speak one language. */}
      {active && (
        <span
          aria-hidden
          className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
          style={{ background: 'var(--accent)', boxShadow: '0 0 6px color-mix(in srgb, var(--accent) 25%, transparent)' }}
        />
      )}
      <Icon
        className={cn('h-3.5 w-3.5 shrink-0', active ? 'text-text-secondary' : 'text-text-muted')}
        strokeWidth={1.6}
      />
      <span
        className={cn(
          'shrink-0 font-mono text-[12.5px] font-medium',
          active ? 'text-text-primary' : 'text-text-secondary'
        )}
      >
        {label}
      </span>
      {meta && (
        <span className="truncate font-mono text-[11px] text-text-tertiary">{meta}</span>
      )}
    </button>
  );
}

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
/** Special sentinel — attach the tail of recent terminal output as context. */
export const TERMINAL_MENTION = '@terminal' as const;
/** Special sentinel — attach the working tree's status + uncommitted diff. */
export const GIT_MENTION = '@git' as const;
/** Special sentinel — attach current workspace diagnostics. */
export const PROBLEMS_MENTION = '@problems' as const;
/** Special sentinel — attach an installed package's README as context. */
export const DOCS_MENTION = '@docs' as const;

export type SpecialMention =
  | typeof CODEBASE_MENTION
  | typeof TERMINAL_MENTION
  | typeof GIT_MENTION
  | typeof PROBLEMS_MENTION
  | typeof DOCS_MENTION;

/** `@docs <partial>` — once the token has a package argument the dropdown
 *  becomes a dependency picker, so the user never has to remember the exact
 *  package id. Returns the partial name, or null when not in that mode. */
function docsQueryOf(query: string): string | null {
  const m = /^docs[\s:]+(.*)$/i.exec(query);
  return m ? m[1]!.trim() : null;
}

interface Props {
  open: boolean;
  query: string;
  anchorEl: HTMLElement | null;
  onSelect(file: FileItem | SpecialMention): void;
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

  // Dependency picker mode — `@docs <partial>`.
  const docsPartial = docsQueryOf(query);
  const [dependencies, setDependencies] = useState<string[]>([]);
  useEffect(() => {
    if (!open || docsPartial === null || dependencies.length > 0) return;
    void window.api.workspace
      .dependencies()
      .then(setDependencies)
      .catch(() => setDependencies([]));
  }, [open, docsPartial, dependencies.length]);
  const depMatches = useMemo(() => {
    if (docsPartial === null) return [];
    const q = docsPartial.toLowerCase();
    const hits = q ? dependencies.filter((d) => d.toLowerCase().includes(q)) : dependencies;
    return hits.slice(0, 30);
  }, [docsPartial, dependencies]);

  // Show @codebase row when query is empty or the partial matches "codebase".
  const inDocsPicker = docsPartial !== null;
  const showCodebaseRow = !inDocsPicker && ('codebase'.startsWith(query.toLowerCase()) || query === '');
  // Same rule for the @terminal row (recent terminal output as context).
  const showTerminalRow = !inDocsPicker && ('terminal'.startsWith(query.toLowerCase()) || query === '');
  // …and the @git row (working tree status + uncommitted diff).
  const showGitRow = !inDocsPicker && ('git'.startsWith(query.toLowerCase()) || query === '');
  // …and the @problems row (workspace diagnostics).
  const showProblemsRow = !inDocsPicker && ('problems'.startsWith(query.toLowerCase()) || query === '');
  // …and the @docs row itself (bare token; the picker replaces it once typed).
  const showDocsRow = !inDocsPicker && ('docs'.startsWith(query.toLowerCase()) || query === '');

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

  // Total navigable rows: special rows (@codebase, @terminal, @git) + file
  // matches + semantic. Order: codebase, terminal, git.
  const terminalIndex = showCodebaseRow ? 1 : 0;
  const gitIndex = terminalIndex + (showTerminalRow ? 1 : 0);
  const problemsIndex = gitIndex + (showGitRow ? 1 : 0);
  const docsIndex = problemsIndex + (showProblemsRow ? 1 : 0);
  const specialRows =
    (showCodebaseRow ? 1 : 0) + (showTerminalRow ? 1 : 0) + (showGitRow ? 1 : 0) +
    (showProblemsRow ? 1 : 0) + (showDocsRow ? 1 : 0);
  // The dependency picker owns the whole list when active.
  const totalRows = inDocsPicker
    ? depMatches.length
    : specialRows + fileMatches.length + semanticShown.length;
  // File rows start at this list index; semantic rows follow the file rows.
  const fileOffset = specialRows;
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
        if (inDocsPicker) {
          const pkg = depMatches[activeIndex];
          // The file branch of acceptMention re-adds the '@', so the payload
          // is the token body: `docs react` → `@docs react `.
          if (pkg) onSelect({ path: `docs ${pkg}`, name: pkg });
          return;
        }
        if (showDocsRow && activeIndex === docsIndex) {
          onSelect(DOCS_MENTION);
          return;
        }
        if (showCodebaseRow && activeIndex === 0) {
          onSelect(CODEBASE_MENTION);
          return;
        }
        if (showTerminalRow && activeIndex === terminalIndex) {
          onSelect(TERMINAL_MENTION);
          return;
        }
        if (showGitRow && activeIndex === gitIndex) {
          onSelect(GIT_MENTION);
          return;
        }
        if (showProblemsRow && activeIndex === problemsIndex) {
          onSelect(PROBLEMS_MENTION);
          return;
        }
        const file =
          activeIndex < semanticOffset
            ? fileMatches[activeIndex - fileOffset]
            : semanticShown[activeIndex - semanticOffset];
        if (file) { recordMentionInsertion(file.path); onSelect(file); }
      }
    };
  }, [open, fileMatches, semanticShown, fileOffset, semanticOffset, showCodebaseRow, showTerminalRow, showGitRow, showProblemsRow, showDocsRow, inDocsPicker, depMatches, terminalIndex, gitIndex, problemsIndex, docsIndex, totalRows, activeIndex, navRef, onSelect]);

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorEl={anchorEl}
      side="top"
      align="start"
      width={340}
      maxHeight={320}
    >
      {/* Same gate as SlashDropdown: Popover keeps children mounted even when
         closed, so build the file-row list only while open — otherwise every
         composer keystroke rebuilt the whole list JSX. */}
      {open && (
      <div aria-label={t('mention.aria')}>
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('mention.optionsAria')}
          className="flex-1 overflow-y-auto px-1.5 py-1"
        >
          {/* @codebase special row — always first when visible */}
          {showCodebaseRow && (
            <MentionRow
              icon={Telescope}
              label="@codebase"
              meta={t('mention.codebaseDesc')}
              active={activeIndex === 0}
              onMouseEnter={() => setActiveIndex(0)}
              onClick={() => onSelect(CODEBASE_MENTION)}
            />
          )}

          {/* @terminal special row — recent terminal output as context */}
          {showTerminalRow && (
            <MentionRow
              icon={Terminal}
              label="@terminal"
              meta={t('mention.terminalDesc')}
              active={activeIndex === terminalIndex}
              onMouseEnter={() => setActiveIndex(terminalIndex)}
              onClick={() => onSelect(TERMINAL_MENTION)}
            />
          )}

          {/* @git special row — working tree status + uncommitted diff */}
          {showGitRow && (
            <MentionRow
              icon={GitBranch}
              label="@git"
              meta={t('mention.gitDesc')}
              active={activeIndex === gitIndex}
              onMouseEnter={() => setActiveIndex(gitIndex)}
              onClick={() => onSelect(GIT_MENTION)}
            />
          )}

          {/* @problems special row — workspace diagnostics */}
          {showProblemsRow && (
            <MentionRow
              icon={AlertTriangle}
              label="@problems"
              meta={t('mention.problemsDesc')}
              active={activeIndex === problemsIndex}
              onMouseEnter={() => setActiveIndex(problemsIndex)}
              onClick={() => onSelect(PROBLEMS_MENTION)}
            />
          )}

          {/* @docs special row — an installed package's README as context */}
          {showDocsRow && (
            <MentionRow
              icon={BookText}
              label="@docs"
              meta={t('mention.docsDesc')}
              active={activeIndex === docsIndex}
              onMouseEnter={() => setActiveIndex(docsIndex)}
              onClick={() => onSelect(DOCS_MENTION)}
            />
          )}

          {/* Dependency picker — `@docs <partial>` lists what package.json
             actually declares, so the agent gets the installed version's
             docs instead of a guessed package id. */}
          {inDocsPicker && depMatches.length === 0 && (
            <div className="px-2.5 py-4 text-center text-[12px] text-text-tertiary">
              {dependencies.length === 0 ? t('mention.docsNoDeps') : t('quickfile.noMatch', { query: docsPartial ?? '' })}
            </div>
          )}
          {inDocsPicker &&
            depMatches.map((dep, i) => (
              <MentionRow
                key={dep}
                icon={Package}
                label={dep}
                active={i === activeIndex}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => onSelect({ path: `docs ${dep}`, name: dep })}
              />
            ))}

          {/* File list */}
          {!inDocsPicker && allFiles.length === 0 && open && !showCodebaseRow && (
            <div className="px-2.5 py-4 text-center text-[12px] text-text-tertiary">
              {t('mention.loading')}
            </div>
          )}
          {!inDocsPicker && allFiles.length > 0 && fileMatches.length === 0 && !showCodebaseRow && (
            <div className="px-2.5 py-4 text-center text-[12px] text-text-tertiary">
              {t('quickfile.noMatch', { query })}
            </div>
          )}
          {!inDocsPicker && fileMatches.map((file, i) => {
            const rowIdx = fileOffset + i;
            return (
              <MentionRow
                key={file.path}
                icon={FileText}
                label={file.name}
                meta={dirOf(file.path)}
                active={rowIdx === activeIndex}
                onMouseEnter={() => setActiveIndex(rowIdx)}
                onClick={() => { recordMentionInsertion(file.path); onSelect(file); }}
              />
            );
          })}

          {/* Semantic matches — files the index judged relevant to the query's
             meaning, that filename matching didn't already surface. */}
          {!inDocsPicker && semanticShown.length > 0 && (
            <div className="px-2.5 pb-0.5 pt-2">
              <span className="vlm-mono-caps text-[9px]">{t('mention.semanticSection')}</span>
            </div>
          )}
          {!inDocsPicker && semanticShown.map((file, i) => {
            const rowIdx = semanticOffset + i;
            return (
              <MentionRow
                key={`sem:${file.path}`}
                icon={FileText}
                label={file.name}
                meta={dirOf(file.path)}
                active={rowIdx === activeIndex}
                onMouseEnter={() => setActiveIndex(rowIdx)}
                onClick={() => { recordMentionInsertion(file.path); onSelect(file); }}
              />
            );
          })}
        </div>
      </div>
      )}
    </Popover>
  );
}
