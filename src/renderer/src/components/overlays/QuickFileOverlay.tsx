/**
 * QuickFileOverlay — VS-Code-style fuzzy file picker.
 *
 * Triggered by Ctrl+P (or Cmd+P on macOS) and via the
 * `vellum:open-file-picker` CustomEvent (e.g. from welcome card CTAs).
 *
 * On selection, dispatches `vlm:fill-chat-input` with `@<path> ` so the
 * chat input's @-mention system can pick it up — the same convention used
 * by @open-tabs.
 *
 * Closes on: Esc, backdrop click.
 * Keyboard nav: Up/Down to highlight, Enter to pick.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { pluralKey, useT } from '@/i18n';

// ── Types ─────────────────────────────────────────────────────────────────────

interface FileEntry {
  path: string;
  name: string;
}

// ── Fuzzy filter ──────────────────────────────────────────────────────────────

/**
 * Filter + rank `files` against `query`.
 *
 * Algorithm: split query by whitespace → each token must appear in
 * `path.toLowerCase()`. Rank: name-startsWith-query > path-contains-query-at-low-idx
 * > rest. Cap at 50 results.
 */
function fuzzyFilter(files: FileEntry[], query: string): FileEntry[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return files.slice(0, 50);

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return files.slice(0, 50);

  const matched: Array<{ entry: FileEntry; score: number }> = [];

  for (const entry of files) {
    const lowerPath = entry.path.toLowerCase();
    const lowerName = entry.name.toLowerCase();

    // Every token must appear somewhere in the full path.
    const allMatch = tokens.every((t) => lowerPath.includes(t));
    if (!allMatch) continue;

    // Score: lower is better (will sort ascending).
    let score = 2; // default bucket

    // Bucket 0: filename starts with the first token.
    if (lowerName.startsWith(tokens[0]!)) {
      score = 0;
    } else {
      // Bucket 1: first-token appears early in the path.
      const idx = lowerPath.indexOf(tokens[0]!);
      if (idx !== -1 && idx < 20) {
        score = 1;
      }
    }

    matched.push({ entry, score });
  }

  matched.sort((a, b) => a.score - b.score);
  return matched.slice(0, 50).map((m) => m.entry);
}

// ── Component ─────────────────────────────────────────────────────────────────

export function QuickFileOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [allFiles, setAllFiles] = useState<FileEntry[]>([]);
  const [results, setResults] = useState<FileEntry[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);

  // ── Open / close helpers ──────────────────────────────────────────────────
  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setActiveIndex(0);
  }, []);

  const openOverlay = useCallback(() => {
    setOpen(true);
    setQuery('');
    setActiveIndex(0);
    // Fetch the file list fresh each time so stale state can't linger.
    setLoading(true);
    window.api.workspace.getAllFiles()
      .then((files) => {
        setAllFiles(files);
        setResults(files.slice(0, 50));
        setLoading(false);
      })
      .catch(() => {
        setAllFiles([]);
        setResults([]);
        setLoading(false);
      });
  }, []);

  // ── Global keydown — Ctrl+P toggle + vellum:open-file-picker ─────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'p') {
        // Bail when Monaco is focused — let the editor handle its own Ctrl+P.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.closest('.monaco-editor')) return;
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) openOverlay();
          else close();
          return !prev;
        });
        return;
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        close();
      }
    }

    function onOpenFilePicker(): void {
      if (!open) openOverlay();
      setOpen(true);
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('vellum:open-file-picker', onOpenFilePicker);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('vellum:open-file-picker', onOpenFilePicker);
    };
  }, [open, close, openOverlay]);

  // Focus input when overlay opens.
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // ── Re-filter as query changes ────────────────────────────────────────────
  useEffect(() => {
    setResults(fuzzyFilter(allFiles, query));
    setActiveIndex(0);
  }, [query, allFiles]);

  // ── Keyboard nav inside the overlay ──────────────────────────────────────
  const onPanelKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, results.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === 'Enter' && results.length > 0) {
        e.preventDefault();
        const entry = results[activeIndex];
        if (entry) selectFile(entry);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    },
    [results, activeIndex, close],
  );

  // Scroll active row into view.
  useEffect(() => {
    const list = resultsRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLLIElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // ── File selection ────────────────────────────────────────────────────────
  function selectFile(entry: FileEntry): void {
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', { detail: { text: '@' + entry.path + ' ' } }),
    );
    close();
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (!open) return null;

  const showEmpty = !loading && query.trim().length > 0 && results.length === 0;

  return createPortal(
    <div
      className="vlm-quickfile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-modal="true"
      role="dialog"
      aria-label={tt('quickfile.aria')}
    >
      <div
        className="vlm-quickfile-panel"
        onKeyDown={onPanelKeyDown}
      >
        {/* ── Input ─────────────────────────────────────────────────── */}
        <input
          ref={inputRef}
          className="vlm-quickfile-input"
          type="text"
          placeholder={tt('quickfile.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          aria-label={tt('quickfile.searchAria')}
          aria-autocomplete="list"
          aria-controls="vlm-quickfile-results"
          aria-activedescendant={
            results[activeIndex] ? `vlm-qf-${activeIndex}` : undefined
          }
        />

        {/* ── Results ───────────────────────────────────────────────── */}
        {loading ? (
          <div className="vlm-quickfile-empty">{tt('quickfile.loading')}</div>
        ) : showEmpty ? (
          <div className="vlm-quickfile-empty">{tt('quickfile.noMatch', { query: query.trim() })}</div>
        ) : (
          <ul
            id="vlm-quickfile-results"
            className="vlm-quickfile-results"
            ref={resultsRef}
            role="listbox"
            aria-label={tt('quickfile.resultsAria')}
          >
            {results.map((entry, idx) => {
              // Split path into dir prefix + filename for visual distinction.
              const lastSlash = Math.max(
                entry.path.lastIndexOf('/'),
                entry.path.lastIndexOf('\\'),
              );
              const dirPart = lastSlash >= 0 ? entry.path.slice(0, lastSlash + 1) : '';
              const filePart = lastSlash >= 0 ? entry.path.slice(lastSlash + 1) : entry.path;

              return (
                <li
                  key={entry.path}
                  id={`vlm-qf-${idx}`}
                  className="vlm-quickfile-row"
                  data-active={idx === activeIndex ? 'true' : undefined}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectFile(entry)}
                >
                  <span className="vlm-quickfile-name">{filePart}</span>
                  {dirPart && (
                    <span className="vlm-quickfile-path">{dirPart}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {/* ── Footer hint ───────────────────────────────────────────── */}
        <div className="vlm-quickfile-footer">
          <span className="vlm-quickfile-footer-keys">
            <kbd>↑↓</kbd> {tt('quickfile.navigate')} &nbsp;
            <kbd>Enter</kbd> {tt('quickfile.insert')} &nbsp;
            <kbd>Esc</kbd> {tt('quickfile.close')}
          </span>
          {!loading && results.length > 0 && (
            <span className="vlm-quickfile-footer-count">
              {tt(pluralKey('turn.files', results.length), { count: results.length })}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
