import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type ReactElement,
  type KeyboardEvent
} from 'react';
import { ChevronDown, ChevronRight, RefreshCw, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useEditor } from '@/stores/editor';
import type { SearchMatch } from '@shared/types';

// ── Types ────────────────────────────────────────────────────────────────────

interface FileGroup {
  filePath: string;
  matches: SearchMatch[];
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function groupByFile(matches: SearchMatch[]): FileGroup[] {
  const map = new Map<string, SearchMatch[]>();
  for (const m of matches) {
    const arr = map.get(m.path) ?? [];
    arr.push(m);
    map.set(m.path, arr);
  }
  return Array.from(map.entries()).map(([filePath, ms]) => ({ filePath, matches: ms }));
}

function basename(p: string): string {
  return p.replace(/\\/g, '/').split('/').pop() ?? p;
}

function dirname(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  parts.pop();
  return parts.join('/');
}

/** Highlight the matched span inside `line` given `query` and search flags. */
function MatchLine({
  line,
  query,
  caseSensitive,
  isRegex
}: {
  line: string;
  query: string;
  caseSensitive: boolean;
  isRegex: boolean;
}): ReactElement {
  if (!query) return <span>{line}</span>;

  let re: RegExp;
  try {
    const src = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(src, caseSensitive ? 'g' : 'gi');
  } catch {
    return <span>{line}</span>;
  }

  const parts: ReactElement[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) {
      parts.push(<span key={key++}>{line.slice(last, m.index)}</span>);
    }
    parts.push(
      <mark key={key++} className="vlm-search-hit">
        {m[0]}
      </mark>
    );
    last = m.index + m[0].length;
    if (m[0].length === 0) { re.lastIndex++; }
  }
  if (last < line.length) parts.push(<span key={key++}>{line.slice(last)}</span>);
  return <>{parts}</>;
}

// ── FileGroupRow ─────────────────────────────────────────────────────────────

function FileGroupRow({
  group,
  query,
  caseSensitive,
  isRegex,
  onOpenMatch
}: {
  group: FileGroup;
  query: string;
  caseSensitive: boolean;
  isRegex: boolean;
  onOpenMatch: (path: string) => void;
}): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const dir = dirname(group.filePath);
  const name = basename(group.filePath);

  return (
    <div className="vlm-search-file-group">
      {/* File header */}
      <button
        type="button"
        className="vlm-search-file-header"
        onClick={() => setCollapsed((c) => !c)}
      >
        <span className="vlm-search-file-chevron">
          {collapsed
            ? <ChevronRight className="h-3 w-3" />
            : <ChevronDown className="h-3 w-3" />
          }
        </span>
        <span className="vlm-search-file-name">{name}</span>
        {dir && <span className="vlm-search-file-dir">{dir}</span>}
        <span className="vlm-search-count-chip">{group.matches.length}</span>
      </button>

      {/* Matches */}
      {!collapsed && group.matches.map((match, idx) => (
        <button
          key={idx}
          type="button"
          className="vlm-search-result"
          onClick={() => onOpenMatch(match.path)}
        >
          {match.before.length > 0 && (
            <div className="vlm-search-context-line">{match.before[0]}</div>
          )}
          <div className="vlm-search-match-line">
            <span className="vlm-search-line-num">{match.line}</span>
            <span className="vlm-search-match-text">
              <MatchLine
                line={match.preview}
                query={query}
                caseSensitive={caseSensitive}
                isRegex={isRegex}
              />
            </span>
          </div>
          {match.after.length > 0 && (
            <div className="vlm-search-context-line">{match.after[0]}</div>
          )}
        </button>
      ))}
    </div>
  );
}

// ── SearchPanel ──────────────────────────────────────────────────────────────

export function SearchPanel(): ReactElement {
  const openTab = useEditor((s) => s.openTab);

  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [isRegex, setIsRegex] = useState(false);
  const [includeGlob, setIncludeGlob] = useState('');
  const [excludeGlob, setExcludeGlob] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Expose focus handle for Cmd+Shift+F
  useEffect(() => {
    const handler = () => { inputRef.current?.focus(); inputRef.current?.select(); };
    window.addEventListener('vlm:focus-search', handler);
    return () => window.removeEventListener('vlm:focus-search', handler);
  }, []);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    setSearched(true);
    try {
      const opts = {
        pattern: q,
        caseSensitive,
        wholeWord,
        regex: isRegex,
        include: includeGlob ? [includeGlob] : undefined,
        exclude: excludeGlob ? [excludeGlob] : undefined,
        maxMatches: 200
      };
      const res = await window.api.workspace.search(opts);
      setResults(res);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [caseSensitive, wholeWord, isRegex, includeGlob, excludeGlob]);

  // Debounce search on query change
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runSearch(query), 250);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, runSearch]);

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      runSearch(query);
    }
    if (e.key === 'Escape') {
      setQuery('');
    }
  }, [query, runSearch]);

  const handleOpenMatch = useCallback(async (filePath: string) => {
    try {
      const file = await window.api.editor.openFile(filePath);
      openTab(file);
    } catch {
      // ignore
    }
  }, [openTab]);

  const groups = groupByFile(results);
  const totalMatches = results.length;

  return (
    <div className="vlm-search-panel flex h-full flex-col overflow-hidden bg-bg-surface">
      {/* Search controls */}
      <div className="shrink-0 border-b border-border-faint px-3 py-2 space-y-1.5">
        {/* Query input */}
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search…"
            className="vlm-search-input w-full"
            autoComplete="off"
            spellCheck={false}
          />
          {loading && (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2">
              <RefreshCw className="h-3 w-3 animate-spin text-text-muted" />
            </span>
          )}
          {!loading && query && (
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-secondary"
              onClick={() => setQuery('')}
              tabIndex={-1}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Toggle pills */}
        <div className="flex items-center gap-1">
          <TogglePill
            label="Aa"
            title="Case sensitive"
            active={caseSensitive}
            onClick={() => setCaseSensitive((v) => !v)}
          />
          <TogglePill
            label="\b"
            title="Whole word"
            active={wholeWord}
            onClick={() => setWholeWord((v) => !v)}
          />
          <TogglePill
            label=".*"
            title="Use regex"
            active={isRegex}
            onClick={() => setIsRegex((v) => !v)}
          />
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="vlm-mono-caps text-[9px] text-text-muted hover:text-text-secondary transition-colors"
            title="Show include / exclude filters"
          >
            {showFilters ? 'Less' : 'Filters'}
          </button>
        </div>

        {/* Include / Exclude */}
        {showFilters && (
          <div className="space-y-1">
            <input
              type="text"
              value={includeGlob}
              onChange={(e) => setIncludeGlob(e.target.value)}
              placeholder="Include (e.g. **/*.ts)"
              className="vlm-search-input-sm w-full"
              spellCheck={false}
            />
            <input
              type="text"
              value={excludeGlob}
              onChange={(e) => setExcludeGlob(e.target.value)}
              placeholder="Exclude (e.g. **/node_modules/**)"
              className="vlm-search-input-sm w-full"
              spellCheck={false}
            />
          </div>
        )}
      </div>

      {/* Results / empty state */}
      <div className="flex-1 overflow-y-auto">
        {!searched && !query && (
          <div className="px-4 py-8 text-center text-[11.5px] text-text-muted">
            Search across files.
          </div>
        )}

        {searched && !loading && results.length === 0 && (
          <div className="px-4 py-8 text-center text-[11.5px] text-text-muted">
            No matches.
          </div>
        )}

        {results.length > 0 && (
          <>
            <div className="px-3 py-1.5 vlm-mono-caps text-[9px] text-text-muted border-b border-border-faint">
              {totalMatches} result{totalMatches !== 1 ? 's' : ''} in {groups.length} file{groups.length !== 1 ? 's' : ''}
            </div>
            {groups.map((group) => (
              <FileGroupRow
                key={group.filePath}
                group={group}
                query={query}
                caseSensitive={caseSensitive}
                isRegex={isRegex}
                onOpenMatch={handleOpenMatch}
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ── TogglePill ────────────────────────────────────────────────────────────────

function TogglePill({
  label,
  title,
  active,
  onClick
}: {
  label: string;
  title: string;
  active: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn('vlm-search-toggle-pill', active && 'is-active')}
    >
      {label}
    </button>
  );
}
