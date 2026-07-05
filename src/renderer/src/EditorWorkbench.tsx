import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Search, X } from 'lucide-react';
import { WindowControls } from './components/WindowControls';
import { BrandMark } from './components/BrandMark';
import { getHighlighter, resolveLang } from './lib/shiki-highlighter';
import { useGit } from './stores/git';
import { useT } from './i18n';

/**
 * EditorWorkbench — the standalone Editor Window (#/editor route, second
 * BrowserWindow). Deliberately READ-ONLY: Vellum's identity is GUI-first
 * agentic coding — the agent edits, the human reads. Monaco was stripped
 * in the Codex transformation; this window is a code explorer: a filterable
 * file list on the left, tabbed shiki-highlighted views on the right.
 * File-focus requests arrive on the editor:focus broadcast (main targets
 * this window when EditorWindow.Open carried a path).
 */

interface OpenTab {
  path: string;
  content: string;
  lang: string | undefined;
  /** 1-based line to highlight + scroll to (from editor:focus). */
  focusLine?: number;
  /** 1-based lines touched by the last live refresh — washed briefly so
   *  the agent's edit is visible the moment it lands. */
  changedLines?: number[];
  /** Bumped per refresh so the wash animation restarts. */
  changeStamp?: number;
}

/** Naive per-line change set between two bodies — enough to point the eye. */
function diffLineNumbers(prev: string, next: string): number[] {
  const a = prev.split('\n');
  const b = next.split('\n');
  const out: number[] = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len && out.length < 200; i++) {
    if (a[i] !== b[i]) out.push(i + 1);
  }
  return out;
}

function CodeView({ tab }: { tab: OpenTab }) {
  const [html, setHtml] = useState<string | null>(null);
  const resolved = resolveLang(tab.lang);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Scroll the focused line into view once content renders. Line height is
  // uniform (mono, 1.55 × 12px) so arithmetic beats DOM measurement here.
  useEffect(() => {
    if (!tab.focusLine || !scrollRef.current) return;
    const lineHeight = 12 * 1.55;
    const target = Math.max(0, (tab.focusLine - 6) * lineHeight);
    scrollRef.current.scrollTop = target;
  }, [tab.focusLine, tab.content, html]);

  useEffect(() => {
    setHtml(null);
    if (!resolved) return;
    let cancelled = false;
    void getHighlighter().then((h) => {
      if (cancelled) return;
      try {
        const out = h.codeToHtml(tab.content, {
          lang: resolved,
          themes: { dark: 'github-dark-default', light: 'github-light-default' },
          defaultColor: false,
        });
        setHtml(out);
      } catch {
        setHtml(null);
      }
    });
    return () => { cancelled = true; };
  }, [tab.content, resolved]);

  const lineNumbers = useMemo(() => {
    const n = tab.content.split('\n').length;
    return Array.from({ length: n }, (_, i) => i + 1).join('\n');
  }, [tab.content]);

  return (
    <div className="vlm-editorwin-code" ref={scrollRef}>
      <pre className="vlm-editorwin-lines" aria-hidden>
        {tab.focusLine || tab.changedLines?.length
          ? lineNumbers.split('\n').map((n, i) => {
              const ln = i + 1;
              const cls =
                tab.changedLines?.includes(ln)
                  ? 'vlm-editorwin-line--changed'
                  : ln === tab.focusLine
                    ? 'vlm-editorwin-line--focus'
                    : undefined;
              return (
                <span key={`${tab.changeStamp ?? 0}-${n}`} className={cls}>
                  {n + '\n'}
                </span>
              );
            })
          : lineNumbers}
      </pre>
      {html ? (
        <div
          className="vlm-editorwin-body-code vlm-md-code-body"
          // Shiki output — sanitised pre/code with token colours.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="vlm-editorwin-body-code vlm-md-code-body vlm-md-code-fallback">
          <code>{tab.content}</code>
        </pre>
      )}
    </div>
  );
}

export function EditorWorkbench() {
  const tt = useT();
  const [files, setFiles] = useState<Array<{ path: string; name: string }>>([]);
  const [query, setQuery] = useState('');
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    void window.api.workspace.getAllFiles().then(setFiles).catch(() => setFiles([]));
  }, []);

  const open = useCallback(async (path: string, focusLine?: number): Promise<void> => {
    setActive(path);
    // Always re-read on open: the agent may have edited the file since this
    // tab was created (the whole point of the window is watching its work).
    try {
      const res = await window.api.editor.openFile(path);
      setTabs((prev) => {
        const next: OpenTab = { path, content: res.content, lang: res.language, focusLine };
        const idx = prev.findIndex((t) => t.path === path);
        if (idx === -1) return [...prev, next];
        const copy = prev.slice();
        copy[idx] = next;
        return copy;
      });
    } catch {
      setActive(null);
    }
  }, []);

  // Focus requests from main (EditorWindow.Open with a path).
  useEffect(() => {
    const unsub = window.api.editor.onFocus?.((req) => { void open(req.path, req.line); });
    return unsub;
  }, [open]);

  // Live refresh: a tracked file changed on disk (usually the agent writing)
  // — re-read it if it's an open tab, without stealing the active tab.
  useEffect(() => {
    const unsub = window.api.editorWindow.onFileChanged?.((relPath) => {
      setTabs((prev) => {
        if (!prev.some((t) => t.path === relPath)) return prev;
        void window.api.editor.openFile(relPath).then((res) => {
          setTabs((cur) => {
            const idx = cur.findIndex((t) => t.path === relPath);
            if (idx === -1) return cur;
            const copy = cur.slice();
            const old = copy[idx]!;
            const changed = diffLineNumbers(old.content, res.content);
            copy[idx] = {
              ...old,
              content: res.content,
              lang: res.language,
              changedLines: changed,
              changeStamp: (old.changeStamp ?? 0) + 1,
              // Pull the eye to the first touched line.
              focusLine: changed[0] ?? old.focusLine,
            };
            return copy;
          });
        }).catch(() => { /* deleted mid-read — keep the last good content */ });
        return prev;
      });
    });
    return unsub;
  }, []);

  const close = (path: string): void => {
    setTabs((prev) => prev.filter((t) => t.path !== path));
    setActive((cur) => {
      if (cur !== path) return cur;
      const rest = tabs.filter((t) => t.path !== path);
      return rest.length > 0 ? rest[rest.length - 1]!.path : null;
    });
  };

  // Dirty markers — the shared git store polls in this window too
  // (bootstrapGitStore runs in main.tsx for every renderer).
  const gitStatus = useGit((s) => s.status);
  const dirtyPaths = useMemo(
    () => new Set((gitStatus?.files ?? []).map((f) => f.path)),
    [gitStatus]
  );

  // Dirty files float to the top — this window exists to watch the agent
  // work, and its touches are what the eye is looking for.
  const shown = useMemo(() => {
    const q = query.toLowerCase();
    const filtered = q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
    const dirty = filtered.filter((f) => dirtyPaths.has(f.path));
    const clean = filtered.filter((f) => !dirtyPaths.has(f.path));
    return [...dirty, ...clean].slice(0, 300);
  }, [files, query, dirtyPaths]);

  const activeTab = tabs.find((t) => t.path === active) ?? null;

  return (
    <div className="vlm-editorwin-root">
      <header className="vlm-editorwin-topbar app-region-drag">
        <div className="flex select-none items-center gap-2 pl-2.5">
          <BrandMark size={15} />
          <span className="text-[11.5px] font-medium text-[var(--text-tertiary)]">
            {tt('editorwin.title')}
          </span>
        </div>
        <div className="flex-1" />
        <div className="app-region-no-drag">
          <WindowControls />
        </div>
      </header>
      <div className="vlm-editorwin-body">
        <aside className="vlm-editorwin-tree">
          <div className="vlm-rail-files-search">
            <Search size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tt('rail.filterFiles')}
              className="vlm-rail-files-input"
            />
          </div>
          <div className="vlm-editorwin-tree-scroll">
            {shown.map((f) => (
              <button
                key={f.path}
                type="button"
                className={`vlm-rail-file-row ${active === f.path ? 'vlm-editorwin-file--active' : ''}`}
                onClick={() => void open(f.path)}
                title={f.path}
              >
                <FileText size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-left">{f.path}</span>
                {dirtyPaths.has(f.path) && <span className="vlm-editorwin-dirty" aria-hidden />}
              </button>
            ))}
          </div>
        </aside>
        <main className="vlm-editorwin-main">
          {tabs.length > 0 && (
            <div className="vlm-editorwin-tabs">
              {tabs.map((t) => (
                <span
                  key={t.path}
                  className={`vlm-editorwin-tab ${t.path === active ? 'is-active' : ''}`}
                >
                  <button type="button" className="vlm-editorwin-tab-name" onClick={() => setActive(t.path)}>
                    {t.path.split('/').pop()}
                    {dirtyPaths.has(t.path) && <span className="vlm-editorwin-dirty ml-1.5 inline-block" aria-hidden />}
                  </button>
                  <button
                    type="button"
                    className="vlm-editorwin-tab-close"
                    onClick={() => close(t.path)}
                    aria-label={tt('common.close')}
                  >
                    <X size={10} strokeWidth={2} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {activeTab ? (
            <CodeView tab={activeTab} />
          ) : (
            <div className="vlm-editorwin-empty">
              <div className="vlm-editorwin-empty-inner">
                <span>{tt('editorwin.empty')}</span>
                {dirtyPaths.size > 0 && (
                  <div className="vlm-editorwin-recent">
                    <span className="vlm-editorwin-recent-label">{tt('editorwin.touched')}</span>
                    {[...dirtyPaths].slice(0, 6).map((p) => (
                      <button key={p} type="button" className="vlm-editorwin-recent-row" onClick={() => void open(p)}>
                        <span className="vlm-editorwin-dirty" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-left">{p}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
