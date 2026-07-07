/**
 * WorkspaceSwitcherOverlay — VS-Code-style fuzzy workspace switcher.
 *
 * Triggered by Ctrl/Cmd+Shift+W (registered in App.tsx) and via the
 * `vellum:open-workspace-switcher` CustomEvent. Lists recent
 * workspaces; selecting one calls window.api.workspace.openAtPath.
 *
 * Keyboard: ↑/↓ navigate, Enter select, Esc close, backdrop click close.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useT } from '@/i18n';

// ── Fuzzy filter ────────────────────────────────────────────────────────────

function fuzzyFilter(paths: string[], query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return paths.slice(0, 25);
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return paths.slice(0, 25);

  const scored: Array<{ path: string; score: number }> = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    let ok = true;
    let score = 0;
    for (const tok of tokens) {
      const at = lower.indexOf(tok);
      if (at < 0) { ok = false; break; }
      score += at;
    }
    if (ok) scored.push({ path, score });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 25).map((s) => s.path);
}

// ── Component ───────────────────────────────────────────────────────────────

export function WorkspaceSwitcherOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<string[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);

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
    setLoading(true);
    window.api.workspace
      .recentFolders()
      .then((folders) => {
        setAll(folders);
        setResults(folders.slice(0, 25));
        setLoading(false);
      })
      .catch(() => {
        setAll([]);
        setResults([]);
        setLoading(false);
      });
  }, []);

  // Mount / unmount listeners for the custom event. openOverlay() already
  // calls setOpen(true) — bind once on mount so we don't rebuild the
  // listener on every open/close transition.
  useEffect(() => {
    const onOpen = (): void => {
      openOverlay();
    };
    window.addEventListener('vellum:open-workspace-switcher', onOpen);
    return () => window.removeEventListener('vellum:open-workspace-switcher', onOpen);
  }, [openOverlay]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    setResults(fuzzyFilter(all, query));
    setActiveIndex(0);
  }, [query, all]);

  const select = useCallback(
    async (path: string) => {
      try {
        // Main sets the root + recents and echoes the path back (null =
        // vanished directory). The renderer store must mirror it — the
        // browse() path below always did, this one didn't, so picking a
        // recent workspace never actually switched (user report 2026-07-07).
        const opened = await window.api.workspace.openAtPath(path);
        if (opened) {
          useChat.getState().setWorkspaceRoot(opened);
        } else {
          window.dispatchEvent(new CustomEvent('vlm:toast', {
            detail: { tone: 'error', message: `Could not open ${path}` },
          }));
        }
      } catch {
        window.dispatchEvent(new CustomEvent('vlm:toast', {
          detail: { tone: 'error', message: `Could not open ${path}` },
        }));
      }
      close();
    },
    [close]
  );

  // Always-available escape hatch — the recent list is empty on a fresh
  // install, so the switcher must be able to reach the native picker or it's
  // a dead end (user report 2026-07-06).
  const browse = useCallback(async () => {
    try {
      const chosen = await window.api.workspace.openFolder();
      if (chosen) useChat.getState().setWorkspaceRoot(chosen);
    } catch { /* dialog cancelled — leave the overlay as-is */ }
    close();
  }, [close]);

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
        const target = results[activeIndex];
        if (target) void select(target);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    },
    [results, activeIndex, close, select]
  );

  useEffect(() => {
    const list = resultsRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLLIElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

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
      aria-label={tt('ws.aria')}
    >
      <div className="vlm-quickfile-panel" onKeyDown={onPanelKeyDown}>
        <input
          ref={inputRef}
          className="vlm-quickfile-input"
          type="text"
          placeholder={tt('ws.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />

        <button
          type="button"
          className="vlm-quickfile-row vlm-ws-browse"
          onClick={() => void browse()}
        >
          <FolderOpen size={13} strokeWidth={1.75} aria-hidden />
          <span className="vlm-quickfile-name">{tt('ws.browse')}</span>
        </button>

        {loading ? (
          <div className="vlm-quickfile-empty">{tt('ws.loading')}</div>
        ) : showEmpty ? (
          <div className="vlm-quickfile-empty">
            {tt('ws.noMatch', { query: query.trim() })}
          </div>
        ) : all.length === 0 ? (
          <div className="vlm-quickfile-empty">
            {tt('ws.noneYet')}
          </div>
        ) : (
          <ul
            className="vlm-quickfile-results"
            ref={resultsRef}
            role="listbox"
            aria-label={tt('ws.resultsAria')}
          >
            {results.map((path, idx) => {
              const lastSlash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
              const name = lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
              const dir = lastSlash >= 0 ? path.slice(0, lastSlash + 1) : '';
              return (
                <li
                  key={path}
                  className="vlm-quickfile-row"
                  data-active={idx === activeIndex ? 'true' : undefined}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => void select(path)}
                >
                  <span className="vlm-quickfile-name">{name || path}</span>
                  {dir && <span className="vlm-quickfile-path">{dir}</span>}
                </li>
              );
            })}
          </ul>
        )}

        <div className="vlm-quickfile-footer">
          <span className="vlm-quickfile-footer-keys">
            <kbd>↑↓</kbd> {tt('quickfile.navigate')} &nbsp;
            <kbd>Enter</kbd> {tt('ws.switch')} &nbsp;
            <kbd>Esc</kbd> {tt('quickfile.close')}
          </span>
          {!loading && all.length > 0 && (
            <span className="vlm-quickfile-footer-count">
              {tt('ws.countOf', { shown: results.length, total: all.length })}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
