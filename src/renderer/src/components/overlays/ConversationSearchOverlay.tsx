/**
 * ConversationSearchOverlay — cross-session full-text search.
 *
 * Toggled via Ctrl+Shift+F (or Cmd+Shift+F). Searches all chat sessions in
 * the current workspace by walking each session's history. Results are ranked
 * by recency (session.updated desc). Clicking a result switches to that
 * session and dispatches a `vlm:jump-to-turn` CustomEvent for the chat
 * timeline to handle.
 *
 * History is cached per-session in a ref for the lifetime of the overlay
 * (no invalidation — sessions don't change while the overlay is open).
 *
 * Closes on: Esc, X button, backdrop click.
 * Keyboard nav: Up/Down to highlight, Enter to open.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { t, useT, pluralKey } from '@/i18n';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { openSession } from '@/components/hub/ProjectsSection';
import type { HistoryTurn } from '@shared/types';

// ── Types ─────────────────────────────────────────────────────────────────────

interface SearchResult {
  /** Stable key: `{chatId}-{turnIndex}` */
  key: string;
  chatId: string;
  sessionTitle: string;
  turnIndex: number;
  turnKind: 'user' | 'assistant';
  /** The full turn text (used for snippet extraction). */
  text: string;
  /** Index of the match inside `text` (case-insensitive). */
  matchIndex: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Extract a short snippet around `matchIndex` with ~40 chars of context. */
function buildSnippetParts(
  text: string,
  matchIndex: number,
  query: string,
): { before: string; match: string; after: string } {
  const CONTEXT = 48;
  const matchEnd = matchIndex + query.length;
  const start = Math.max(0, matchIndex - CONTEXT);
  const end = Math.min(text.length, matchEnd + CONTEXT);

  const rawBefore = text.slice(start, matchIndex);
  const rawMatch = text.slice(matchIndex, matchEnd);
  const rawAfter = text.slice(matchEnd, end);

  const before = (start > 0 ? '…' : '') + rawBefore;
  const after = rawAfter + (end < text.length ? '…' : '');

  return { before, match: rawMatch, after };
}

// ── Component ─────────────────────────────────────────────────────────────────

export function ConversationSearchOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [searching, setSearching] = useState(false);

  // Session list from the store (bootstrapped with null = all workspaces).
  const allSessions = useChatSessions((s) => s.sessions);

  // Narrow to the active project's workspace.
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);

  const activeWorkspaceId: string | null = (() => {
    if (!activeProjectId) return null;
    return projects.find((p) => p.id === activeProjectId)?.workspaceId ?? null;
  })();

  // Sessions in scope: if we have an active project with a workspace, filter
  // to that workspace; otherwise show all (folder-less or cross-workspace).
  const scopedSessions = activeWorkspaceId
    ? allSessions.filter((s) => s.workspaceId === activeWorkspaceId && !s.archived)
    : allSessions.filter((s) => !s.archived);

  // History cache — persists for the life of the overlay so repeated keystrokes
  // don't re-fetch. Map<chatId, HistoryTurn[]>.
  const historyCache = useRef<Map<string, HistoryTurn[]>>(new Map());

  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResults([]);
    setActiveIndex(0);
  }, []);

  // ── Global keydown — Ctrl+Shift+F toggle ──────────────────────────────────
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
        // Bail when Monaco (or any contentEditable in its tree) is focused,
        // so the IDE's built-in find doesn't conflict. We check for a
        // `.monaco-editor` ancestor rather than blanket-bailing on all
        // contentEditable, so plain text inputs in the chat bar still let us in.
        const active = document.activeElement;
        if (active instanceof HTMLElement) {
          if (active.closest('.monaco-editor')) return;
        }
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) {
            historyCache.current.clear();
          }
          return !prev;
        });
        return;
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  // Focus input when overlay opens.
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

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
        const hit = results[activeIndex];
        if (hit) void selectResult(hit);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    },
    [results, activeIndex, close], // selectResult added below via ref pattern
  );

  // Scroll active row into view.
  useEffect(() => {
    const list = resultsRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLLIElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // ── Search logic ─────────────────────────────────────────────────────────
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setActiveIndex(0);
      setSearching(false);
      return;
    }

    debounceRef.current = setTimeout(() => {
      void runSearch(trimmed);
    }, 200);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, scopedSessions.length]);

  async function runSearch(q: string): Promise<void> {
    setSearching(true);
    const lower = q.toLowerCase();
    const hits: SearchResult[] = [];

    // FTS5 backend returns bm25-ranked chat ids + snippet — much faster
    // than walking every session's history client-side. Falls back to the
    // legacy walk path when the IPC isn't available (older main builds).
    let rankedIds: string[] | null = null;
    try {
      const ftsHits = await window.api.chatSessions.search(q, 30);
      // Filter to in-scope sessions; keep FTS rank order.
      const inScope = new Set(scopedSessions.map((s) => s.id));
      rankedIds = ftsHits.map((h) => h.chatId).filter((id) => inScope.has(id));
    } catch {
      rankedIds = null;
    }

    const sessionList = rankedIds === null
      ? scopedSessions
      : rankedIds
          .map((id) => scopedSessions.find((s) => s.id === id))
          .filter((s): s is typeof scopedSessions[number] => s !== undefined);

    for (const session of sessionList) {
      let turns = historyCache.current.get(session.id);
      if (!turns) {
        try {
          turns = await window.api.chatSessions.getHistory(session.id);
          historyCache.current.set(session.id, turns);
        } catch {
          // Session may have been deleted between listing and fetching — skip.
          continue;
        }
      }

      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i];
        if (!turn) continue;
        const text = turn.text ?? '';
        const matchIndex = text.toLowerCase().indexOf(lower);
        if (matchIndex === -1) continue;
        hits.push({
          key: `${session.id}-${i}`,
          chatId: session.id,
          sessionTitle: session.title || t('hub.untitledChat'),
          turnIndex: i,
          turnKind: turn.kind,
          text,
          matchIndex,
        });
      }
    }

    setResults(hits);
    setActiveIndex(0);
    setSearching(false);
  }

  // ── Result selection ──────────────────────────────────────────────────────
  async function selectResult(hit: SearchResult): Promise<void> {
    close();
    // Route through openSession so the renderer reloads turns from the
    // picked session before the jump-to-turn event fires. Without this,
    // the overlay was switching the main-process session but the
    // chat-timeline kept rendering the previous chat's turns, so
    // vlm:jump-to-turn either landed nowhere or scrolled to the wrong row.
    const loadTurns = useChat.getState().loadTurns;
    const setActiveChatId = useChatSessions.getState().setActiveChatId;
    await openSession(hit.chatId, loadTurns, setActiveChatId);
    // Defer the jump-to-turn until the next frame so historyToTurns has
    // actually committed to useChat.turns before ChatTimeline runs its
    // virtualizer.scrollToIndex.
    requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent('vlm:jump-to-turn', { detail: { turnIndex: hit.turnIndex } }),
      );
    });
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (!open) return null;

  const trimmedQuery = query.trim();
  const showEmpty = !searching && trimmedQuery.length > 0 && results.length === 0;

  return createPortal(
    <div
      className="vlm-conv-search-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-modal="true"
      role="dialog"
      aria-label={tt('convSearch.aria')}
    >
      <div
        className="vlm-conv-search-panel"
        onKeyDown={onPanelKeyDown}
      >
        {/* ── Header / Input ─────────────────────────────────────────── */}
        <div className="vlm-conv-search-header">
          <input
            ref={inputRef}
            className="vlm-conv-search-input"
            type="text"
            placeholder={tt('convSearch.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-label={tt('convSearch.inputAria')}
            aria-autocomplete="list"
            aria-controls="vlm-conv-search-results"
            aria-activedescendant={
              results[activeIndex] ? `vlm-csr-${results[activeIndex].key}` : undefined
            }
          />
          <button
            type="button"
            className="vlm-conv-search-close"
            onClick={close}
            aria-label={tt('convSearch.closeAria')}
          >
            <X size={13} />
          </button>
        </div>

        {/* ── Results ───────────────────────────────────────────────── */}
        {showEmpty ? (
          <div className="vlm-conv-search-empty">
            {tt('convSearch.noMatches')} <em>{trimmedQuery}</em>
          </div>
        ) : (
          <ul
            id="vlm-conv-search-results"
            className="vlm-conv-search-results"
            ref={resultsRef}
            role="listbox"
            aria-label={tt('card.searchResultsAria')}
          >
            {results.map((hit, idx) => {
              const { before, match, after } = buildSnippetParts(
                hit.text,
                hit.matchIndex,
                trimmedQuery,
              );
              return (
                <li
                  key={hit.key}
                  id={`vlm-csr-${hit.key}`}
                  className="vlm-conv-search-result-row"
                  data-active={idx === activeIndex ? 'true' : undefined}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => void selectResult(hit)}
                >
                  <div className="vlm-conv-search-session-title">
                    {hit.sessionTitle}
                    <span className="vlm-conv-search-turn-badge">
                      {hit.turnKind === 'user' ? tt('convSearch.you') : tt('convSearch.ai')} · {tt('convSearch.turnN', { n: hit.turnIndex + 1 })}
                    </span>
                  </div>
                  <div className="vlm-conv-search-snippet">
                    {before}
                    <mark>{match}</mark>
                    {after}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* ── Footer ────────────────────────────────────────────────── */}
        <div className="vlm-conv-search-footer">
          {searching && (
            <span className="vlm-conv-search-searching">{tt('convSearch.searching')}</span>
          )}
          {!searching && results.length > 0 && (
            <span>{tt(pluralKey('convSearch.results', results.length), { count: results.length })}</span>
          )}
          <span className="vlm-conv-search-footer-keys">
            <kbd>↑↓</kbd> {tt('quickfile.navigate')} &nbsp;
            <kbd>Enter</kbd> {tt('convSearch.open')} &nbsp;
            <kbd>Esc</kbd> {tt('quickfile.close')}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
