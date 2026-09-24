import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Save, FileCode2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useEditorTabs } from '@/stores/editor-tabs';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';
import { isMarkdownPath } from '@/lib/markdown-doc';
import { MarkdownDocPreview } from './MarkdownDocPreview';

/**
 * RailEditorPane — a real code editor inside the rail.
 *
 * Reading a file used to mean a modal over the middle of the conversation:
 * it covered the thing you were reading it FOR, and it was read-only, so any
 * edit meant asking the agent. The editor now lives beside the chat like the
 * other rail panels, with tabs, and it writes.
 *
 * Monaco is loaded lazily on first open — it is a large chunk and a session
 * that never opens a file should never pay for it. A Markdown file opens as
 * its rendered document (Preview); Raw is the editor, and Monaco loads only
 * when a file is first shown that way.
 */

type Monaco = typeof import('monaco-editor');
type Editor = import('monaco-editor').editor.IStandaloneCodeEditor;

let monacoPromise: Promise<Monaco> | null = null;
/** Set once Monaco has finished loading. Read by the diagnostics listener,
 *  which answers `@problems` from the open models and must NOT pull the
 *  editor in just to find out there is nothing open. */
let loadedMonaco: Monaco | null = null;

/** Monaco, only if a file was opened this session. Never loads it. */
export function monacoIfLoaded(): Monaco | null {
  return loadedMonaco;
}

/** Load Monaco once per session and register the app's theme. */
async function loadMonaco(): Promise<Monaco> {
  if (!monacoPromise) {
    monacoPromise = import('monaco-editor').then((monaco) => {
      // No web workers: Vellum uses the editor for reading and small edits,
      // not for a language service. Without this, Monaco logs a worker error
      // on every mount and falls back to the same behaviour anyway.
      (self as unknown as { MonacoEnvironment?: unknown }).MonacoEnvironment = {
        getWorker: () => ({
          postMessage: () => {},
          terminate: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      };
      const read = (name: string, fallback: string): string => {
        const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return v || fallback;
      };
      monaco.editor.defineTheme('vellum', {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: {
          // Track the app palette so the editor is part of the window, not a
          // panel from another product.
          'editor.background': read('--bg-base', '#101010'),
          'editor.foreground': read('--text-primary', '#E6E8EA'),
          'editorLineNumber.foreground': read('--text-muted', '#4C5157'),
          'editorLineNumber.activeForeground': read('--text-secondary', '#A0A5AB'),
          'editor.lineHighlightBackground': read('--bg-surface', '#101113'),
          'editorGutter.background': read('--bg-base', '#101010'),
          'editorWidget.background': read('--bg-elevated', '#16181A'),
          'editorIndentGuide.background1': read('--border-faint', '#191B1D'),
        },
      });
      loadedMonaco = monaco;
      return monaco;
    }).catch((err: unknown) => {
      // A failed load must not be the answer for the rest of the session:
      // the next open (or Retry) asks again.
      monacoPromise = null;
      throw err;
    });
  }
  return monacoPromise;
}

/** Monaco's language id for a path, by extension. */
function languageFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
    md: 'markdown', markdown: 'markdown', yml: 'yaml', yaml: 'yaml',
    py: 'python', rs: 'rust', go: 'go', java: 'java', rb: 'ruby', php: 'php',
    sh: 'shell', bash: 'shell', ps1: 'powershell', sql: 'sql', xml: 'xml', toml: 'ini',
  };
  return map[ext] ?? 'plaintext';
}

export function RailEditorPane() {
  const tt = useT();
  const tabs = useEditorTabs((s) => s.tabs);
  const activePath = useEditorTabs((s) => s.activePath);
  const setActive = useEditorTabs((s) => s.setActive);
  const close = useEditorTabs((s) => s.close);
  const markSaved = useEditorTabs((s) => s.markSaved);
  const setDirty = useEditorTabs((s) => s.setDirty);

  const paneRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Bumped once Monaco has finished loading and the editor exists.
   *
   * Without it the FIRST file opened rendered blank. Monaco loads
   * asynchronously, so on the opening render the model effect below found no
   * editor and returned; by the time the editor existed, nothing had changed
   * that would run that effect again, and it kept the empty value it was
   * created with. A second file looked fine — `active` had changed — which is
   * why it read as "sometimes".
   */
  const [ready, setReady] = useState(0);
  /** Bumped by Retry, so the mount effect runs again after a failed load. */
  const [attempt, setAttempt] = useState(0);
  /** Suppress the dirty flag while WE are the ones writing into the model. */
  const applyingRef = useRef(false);

  /** Markdown tabs the reader switched to Raw. Every other Markdown tab is
   *  shown as its document. */
  const [rawPaths, setRawPaths] = useState<ReadonlySet<string>>(() => new Set());

  const active = useMemo(() => tabs.find((t) => t.path === activePath) ?? null, [tabs, activePath]);
  const markdown = !!active && isMarkdownPath(active.path);
  const previewing = !!active && markdown && !rawPaths.has(active.path);

  const setRaw = useCallback((path: string, raw: boolean) => {
    setRawPaths((prev) => {
      if (prev.has(path) === raw) return prev;
      const next = new Set(prev);
      if (raw) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);

  // Mount the editor once the pane has a host element and a file to show in
  // it. A document being previewed needs no editor, so it loads none.
  useEffect(() => {
    if (!hostRef.current || editorRef.current || !active || previewing) return;
    let disposed = false;
    setLoading(true);
    void loadMonaco()
      .then((monaco) => {
        if (disposed || !hostRef.current) return;
        monacoRef.current = monaco;
        editorRef.current = monaco.editor.create(hostRef.current, {
          value: '',
          theme: 'vellum',
          automaticLayout: true,
          fontSize: 12.5,
          fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
          lineHeight: 1.6,
          minimap: { enabled: true, renderCharacters: false },
          scrollBeyondLastLine: false,
          renderLineHighlight: 'line',
          smoothScrolling: true,
          padding: { top: 10, bottom: 10 },
          tabSize: 2,
        });
        editorRef.current.onDidChangeModelContent(() => {
          if (applyingRef.current) return; // our own setValue, not a user edit
          const path = useEditorTabs.getState().activePath;
          if (path) setDirty(path, true);
        });
        setReady((n) => n + 1);
      })
      .catch((err: unknown) => {
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [active, setDirty, attempt, previewing]);

  // Dispose on unmount — Monaco holds DOM + model references.
  useEffect(() => {
    return () => {
      editorRef.current?.dispose();
      editorRef.current = null;
    };
  }, []);

  // Swap the model whenever the active tab changes. Each tab keeps its own
  // model so cursor position and undo history survive tab switching.
  useEffect(() => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    if (!monaco || !editor || !active) return;
    const uri = monaco.Uri.parse(`vellum://${active.path}`);
    const model =
      monaco.editor.getModel(uri) ??
      monaco.editor.createModel(active.content, languageFor(active.path), uri);
    if (model.getValue() !== active.content && !active.dirty) {
      // Reloading disk content is not an edit — flagging it dirty would mark
      // a freshly opened file as unsaved.
      applyingRef.current = true;
      model.setValue(active.content);
      applyingRef.current = false;
    }
    editor.setModel(model);
    if (previewing) return;
    if (active.line && active.line > 0) {
      editor.revealLineInCenter(active.line);
      editor.setPosition({ lineNumber: active.line, column: 1 });
    }
    editor.focus();
  }, [active, ready, previewing]);

  const save = useCallback(async () => {
    const editor = editorRef.current;
    const path = useEditorTabs.getState().activePath;
    if (!editor || !path) return;
    try {
      await window.api.editor.saveFile(path, editor.getValue());
      markSaved(path, editor.getValue());
      toast.success(tt('editor.saved', { path }));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  }, [markSaved, tt]);

  // While the pane has focus: Ctrl/Cmd+S saves the active tab, and
  // Ctrl/Cmd+Shift+V turns a Markdown tab between its document and its source
  // (the keys VS Code gives the same switch).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || !paneRef.current?.contains(document.activeElement)) return;
      const key = e.key.toLowerCase();
      if (key === 's' && !e.shiftKey) {
        e.preventDefault();
        void save();
      } else if (key === 'v' && e.shiftKey && active && markdown) {
        e.preventDefault();
        setRaw(active.path, previewing);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, active, markdown, previewing, setRaw]);

  /** What the preview shows: the buffer, unsaved edits included, once the
   *  file has been open in Raw; the file as loaded before that. */
  const previewSource = (): string => {
    if (!active) return '';
    const model = monacoRef.current?.editor.getModel(monacoRef.current.Uri.parse(`vellum://${active.path}`));
    return model ? model.getValue() : active.content;
  };

  if (tabs.length === 0) {
    return (
      <div className="vlm-rail-editor-empty">
        <FileCode2 size={20} strokeWidth={1.5} className="opacity-40" />
        <p className="vlm-rail-editor-empty-title">{tt('editor.emptyTitle')}</p>
        <p className="vlm-rail-editor-empty-hint">{tt('editor.emptyHint')}</p>
      </div>
    );
  }

  return (
    <div className="vlm-rail-editor" ref={paneRef}>
      <div className="vlm-rail-editor-tabs" role="tablist">
        {tabs.map((t) => (
          <div
            key={t.path}
            role="tab"
            aria-selected={t.path === activePath}
            className={cn('vlm-rail-editor-tab', t.path === activePath && 'is-active')}
            onClick={() => setActive(t.path)}
            onKeyDown={(e) => { if (e.key === 'Enter') setActive(t.path); }}
            tabIndex={0}
            title={t.path}
          >
            <span className="vlm-rail-editor-tab-name">{t.path.split(/[\\/]/).pop()}</span>
            {t.dirty && <span className="vlm-rail-editor-dot" aria-label={tt('editor.unsaved')} />}
            <button
              type="button"
              className="vlm-rail-editor-tab-close"
              onClick={(e) => { e.stopPropagation(); close(t.path); }}
              aria-label={tt('common.close')}
            >
              <X size={10} strokeWidth={2.5} />
            </button>
          </div>
        ))}
        {markdown && active && (
          <div className="vlm-rail-editor-view" role="group" aria-label={tt('editor.viewAs')}>
            <button
              type="button"
              aria-pressed={previewing}
              className={cn('vlm-rail-editor-view-btn', previewing && 'is-on')}
              onClick={() => setRaw(active.path, false)}
            >
              {tt('editor.preview')}
            </button>
            <button
              type="button"
              aria-pressed={!previewing}
              className={cn('vlm-rail-editor-view-btn', !previewing && 'is-on')}
              onClick={() => setRaw(active.path, true)}
            >
              {tt('editor.raw')}
            </button>
          </div>
        )}
        <button
          type="button"
          className={cn('vlm-rail-editor-save', markdown && 'is-after-view')}
          onClick={() => void save()}
          disabled={!active?.dirty}
          title={tt('editor.save')}
          aria-label={tt('editor.save')}
        >
          <Save size={12} strokeWidth={1.75} />
        </button>
      </div>
      {previewing && active && <MarkdownDocPreview path={active.path} source={previewSource()} />}
      {error && !previewing ? (
        <div className="vlm-rail-editor-empty" role="alert">
          <p className="vlm-rail-editor-empty-title">{tt('editor.loadFailed')}</p>
          <p className="vlm-rail-editor-error-detail">{error}</p>
          <button
            type="button"
            className="vlm-rail-open-btn"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            {tt('common.retry')}
          </button>
        </div>
      ) : (
        // Kept mounted under the preview so the editor, its models and their
        // undo history survive a switch to Preview and back.
        <div className="vlm-rail-editor-host" ref={hostRef} aria-busy={loading} hidden={previewing} />
      )}
    </div>
  );
}
