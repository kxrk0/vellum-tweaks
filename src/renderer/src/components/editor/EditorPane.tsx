import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactElement
} from 'react';
import type { TabResponse, AIAuthorshipEntry, LspMissingServerHint } from '@shared/types';
import { useDebug } from '@/stores/debug';
import { createPortal } from 'react-dom';
import MonacoEditor, { DiffEditor, type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import * as Icons from 'lucide-react';
import { X, Pin, PinOff, FolderOpen, Link, ChevronRight, Settings as SettingsIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useEditor, type EditorTab, type EditorPane as EditorPaneData } from '@/stores/editor';
import { useEditorSettings } from '@/stores/editor-settings';
import { ResizeHandle } from '@/components/ResizeHandle';
import type { DiagnosticsRequestPayload } from '@shared/types';
import { Breadcrumbs } from './Breadcrumbs';
import { InlineEditOverlay, type InlineEditState } from './InlineEditOverlay';
import { SettingsContent } from '@/components/Settings';
import { registerVellumActions } from '@/lib/monaco-vellum-actions';
import { attachDiagnosticsActions, subscribeDiagnostics } from '@/lib/monaco-diagnostics';

// ============================================================
// Monaco theme
// ============================================================

let themeRegistered = false;

function ensureTheme(monaco: typeof Monaco): void {
  if (themeRegistered) return;
  themeRegistered = true;
  monaco.editor.defineTheme('vellum-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'e4e4e4' },
      { token: 'comment', foreground: '525252', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'a3a3a3', fontStyle: 'bold' },
      { token: 'string', foreground: 'c4c4c4' },
      { token: 'number', foreground: 'a8a8a8' },
      { token: 'type', foreground: 'd4d4d4' },
      { token: 'class', foreground: 'e4e4e4', fontStyle: 'bold' },
      { token: 'function', foreground: 'cccccc' },
      { token: 'variable', foreground: 'e4e4e4' },
      { token: 'operator', foreground: '737373' },
      { token: 'delimiter', foreground: '525252' }
    ],
    colors: {
      'editor.background': '#0e0e0e',
      'editor.foreground': '#e4e4e4',
      'editor.lineHighlightBackground': '#1d1d1d',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#2c2c2c',
      'editor.inactiveSelectionBackground': '#1f1f1f',
      'editorLineNumber.foreground': '#404040',
      'editorLineNumber.activeForeground': '#737373',
      'editorCursor.foreground': '#ffffff',
      'editorWhitespace.foreground': '#2c2c2c',
      'editorIndentGuide.background': '#1f1f1f',
      'editorIndentGuide.activeBackground': '#2c2c2c',
      'editorBracketMatch.background': '#2c2c2c',
      'editorBracketMatch.border': '#404040',
      'editorWidget.background': '#161616',
      'editorWidget.border': '#2c2c2c',
      'editorSuggestWidget.background': '#161616',
      'editorSuggestWidget.border': '#2c2c2c',
      'editorSuggestWidget.selectedBackground': '#1d1d1d',
      'input.background': '#1d1d1d',
      'input.border': '#2c2c2c',
      'editorWidget.foreground': '#e4e4e4',
      'editorFind.background': '#161616',
      'editorFindMatch.background': '#3a3a2e',
      'editorFindMatch.border': '#6b6b40',
      'editorFindMatchHighlight.background': '#2a2a1e',
      'editorFindMatchHighlight.border': '#00000000',
      'editorFindRangeHighlight.background': '#1e1e1e',
      'findMatchBackground': '#3a3a2e',
      'findMatchBorder': '#6b6b40',
      'findMatchHighlightBackground': '#2a2a1e',
      'inputOption.activeBorder': '#525252',
      'inputOption.activeBackground': '#2c2c2c',
      'inputOption.activeForeground': '#e4e4e4',
      'scrollbarSlider.background': '#2c2c2c80',
      'scrollbarSlider.hoverBackground': '#40404080',
      'scrollbarSlider.activeBackground': '#404040',
      'diffEditor.insertedTextBackground': '#50e3c21a',
      'diffEditor.removedTextBackground': '#ee00001a',
      'diffEditor.insertedLineBackground': '#50e3c212',
      'diffEditor.removedLineBackground': '#ee000012',
      'diffEditorGutter.insertedLineBackground': '#50e3c20d',
      'diffEditorGutter.removedLineBackground': '#ee00000d'
    }
  });
}

// ============================================================
// Language detection
// ============================================================

export function detectLanguage(filename: string): string {
  const ext = filename.includes('.')
    ? filename.split('.').pop()!.toLowerCase()
    : '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'typescript', mts: 'typescript',
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    json: 'json', jsonc: 'json',
    md: 'markdown', mdx: 'markdown',
    html: 'html', htm: 'html',
    css: 'css', scss: 'scss', less: 'less',
    py: 'python', rs: 'rust', go: 'go', java: 'java',
    kt: 'kotlin', swift: 'swift', c: 'c', cpp: 'cpp', cc: 'cpp',
    h: 'cpp', cs: 'csharp', rb: 'ruby', sh: 'shell', bash: 'shell',
    zsh: 'shell', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini',
    env: 'ini', sql: 'sql', graphql: 'graphql', gql: 'graphql',
    xml: 'xml', svg: 'xml', vue: 'html', svelte: 'html'
  };
  return map[ext] ?? 'plaintext';
}

// ============================================================
// Tab context menu
// ============================================================

interface TabContextMenuProps {
  x: number;
  y: number;
  tab: EditorTab;
  paneId: string;
  isPinned: boolean;
  onClose: () => void;
}

function TabContextMenu({ x, y, tab, paneId, isPinned, onClose }: TabContextMenuProps): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const closeTab = useEditor((s) => s.closeTab);
  const closeOthers = useEditor((s) => s.closeOthers);
  const closeRight = useEditor((s) => s.closeRight);
  const closeAll = useEditor((s) => s.closeAll);
  const pinTab = useEditor((s) => s.pinTab);
  const unpinTab = useEditor((s) => s.unpinTab);

  // Clamp to viewport
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.right > vw) el.style.left = `${Math.max(4, vw - rect.width - 8)}px`;
    if (rect.bottom > vh) el.style.top = `${Math.max(4, vh - rect.height - 8)}px`;
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    const handlePointer = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', handleKey);
    document.addEventListener('pointerdown', handlePointer);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('pointerdown', handlePointer);
    };
  }, [onClose]);

  function act(fn: () => void): void {
    fn();
    onClose();
  }

  const basename = tab.path.split(/[/\\]/).pop() ?? tab.path;

  return createPortal(
    <div
      ref={menuRef}
      className="vlm-tree-context-menu vlm-editor-tab-context-menu"
      style={{ left: x, top: y }}
      role="menu"
      aria-label="Tab context menu"
    >
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => closeTab(tab.id))}>
        <span className="vlm-ctx-icon"><X className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Close</span>
        <span className="vlm-ctx-shortcut">Cmd+W</span>
      </button>
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => closeOthers(paneId, tab.id))}>
        <span className="vlm-ctx-icon"><X className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Close Others</span>
      </button>
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => closeRight(paneId, tab.id))}>
        <span className="vlm-ctx-icon"><ChevronRight className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Close to the Right</span>
      </button>
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => closeAll(paneId))}>
        <span className="vlm-ctx-icon"><X className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Close All</span>
      </button>

      <div className="vlm-tree-context-divider" role="separator" />

      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => isPinned ? unpinTab(tab.path) : pinTab(tab.path))}>
        <span className="vlm-ctx-icon">
          {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </span>
        <span className="vlm-ctx-label">{isPinned ? 'Unpin' : 'Pin'}</span>
      </button>

      <div className="vlm-tree-context-divider" role="separator" />

      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => window.api.workspace.fs.revealInOS(tab.path))}>
        <span className="vlm-ctx-icon"><FolderOpen className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Reveal in File Tree</span>
      </button>
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => navigator.clipboard.writeText(tab.path))}>
        <span className="vlm-ctx-icon"><Link className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Copy Path</span>
      </button>
      <button type="button" role="menuitem" className="vlm-tree-context-row"
        onClick={() => act(() => {
          // Relative: strip workspace root prefix if possible
          const rel = tab.path.replace(/^.*[\\/](?=[^\\/]+[\\/])/, '');
          navigator.clipboard.writeText(rel);
        })}>
        <span className="vlm-ctx-icon"><ChevronRight className="h-3.5 w-3.5" /></span>
        <span className="vlm-ctx-label">Copy Relative Path</span>
      </button>

      {/* Keep as aria label fallback */}
      <span className="sr-only">{basename}</span>
    </div>,
    document.body
  );
}

// ============================================================
// Tab chip
// ============================================================

interface TabChipProps {
  tab: EditorTab;
  paneId: string;
  active: boolean;
  isPinned: boolean;
  onActivate: () => void;
  onClose: () => void;
  onDragStart: (e: DragEvent<HTMLButtonElement>) => void;
  onDragOver: (e: DragEvent<HTMLButtonElement>) => void;
  onDrop: (e: DragEvent<HTMLButtonElement>) => void;
  onDragLeave: (e: DragEvent<HTMLButtonElement>) => void;
  isDragOver: boolean;
}

function resolveVirtualIcon(iconName: string | undefined): React.ComponentType<{ size?: number; className?: string }> {
  if (!iconName) return SettingsIcon;
  const candidate = (Icons as Record<string, unknown>)[iconName];
  if (typeof candidate === 'function') return candidate as React.ComponentType<{ size?: number; className?: string }>;
  return SettingsIcon;
}

function TabChip({
  tab, paneId, active, isPinned,
  onActivate, onClose,
  onDragStart, onDragOver, onDrop, onDragLeave, isDragOver
}: TabChipProps): ReactElement {
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isVirtual = tab.kind === 'virtual';
  const isDiff = tab.kind === 'diff';
  const displayLabel = (isVirtual || isDiff)
    ? (tab.title ?? tab.path)
    : (tab.path.split(/[/\\]/).pop() ?? tab.path);
  // keep basename for context menu (file tabs only)
  const basename = tab.path.split(/[/\\]/).pop() ?? tab.path;

  return (
    <>
      <button
        type="button"
        draggable={true}
        onClick={onActivate}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY });
        }}
        onDragStart={(e) => {
          setIsDragging(true);
          onDragStart(e);
        }}
        onDragEnd={() => setIsDragging(false)}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={onDragLeave}
        className={cn(
          'vlm-editor-tab group relative flex h-9 shrink-0 items-center gap-1.5 border-b-2 px-3 text-[12.5px] transition-colors duration-100 select-none',
          active
            ? 'border-b-text-primary bg-bg-elevated text-text-primary'
            : 'border-b-transparent bg-transparent text-text-secondary hover:bg-bg-elevated hover:text-text-primary',
          isPinned && 'is-pinned',
          isDragging && 'is-dragging',
          isDragOver && 'is-drag-over'
        )}
      >
        {/* Saved flash */}
        {tab.savedFlash && (
          <span
            className="absolute left-0 top-0 h-0.5 w-full"
            style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)' }}
          />
        )}

        {/* Drop indicator */}
        {isDragOver && (
          <span className="vlm-editor-tab-drop-indicator" />
        )}

        {/* Virtual tab: show icon */}
        {isVirtual && (() => {
          const VIcon = resolveVirtualIcon(tab.iconName);
          return <VIcon className="h-3 w-3 shrink-0 text-text-muted" />;
        })()}

        {/* Diff tab: compare icon */}
        {isDiff && <Icons.GitCompare className="h-3 w-3 shrink-0 text-text-muted" />}

        {/* Pin icon (always visible on pinned file tabs) */}
        {!isVirtual && isPinned && (
          <Pin className="h-2.5 w-2.5 shrink-0 text-text-muted" aria-label="Pinned" />
        )}

        {/* Dirty dot (file tabs only) */}
        {!isVirtual && tab.dirty && !isPinned && (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-secondary" aria-label="Unsaved changes" />
        )}

        <span className="max-w-[160px] truncate">{displayLabel}</span>

        {/* Close — hidden for pinned tabs */}
        {!isPinned && (
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); onClose(); }
            }}
            aria-label={`Close ${basename}`}
            className={cn(
              '-mr-1 grid h-4 w-4 place-items-center rounded text-text-muted transition-colors hover:bg-bg-overlay hover:text-text-primary',
              (tab.dirty || isDiff) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            )}
          >
            <X className="h-2.5 w-2.5" />
          </span>
        )}
      </button>

      {ctxMenu && (
        <TabContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          tab={tab}
          paneId={paneId}
          isPinned={isPinned}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>
  );
}

// ============================================================
// Blame helper
// ============================================================

function relativeTime(isoDate: string): string {
  const ms = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

// ============================================================
// Single Monaco pane
// ============================================================

interface MonacoPaneProps {
  pane: EditorPaneData;
  isActive: boolean;
}

function MonacoPane({ pane, isActive }: MonacoPaneProps): ReactElement {
  const pinnedPaths = useEditor((s) => s.pinnedPaths);
  const setActivePane = useEditor((s) => s.setActivePane);
  const setActiveTab = useEditor((s) => s.setActiveTab);
  const closeTab = useEditor((s) => s.closeTab);
  const updateTabContent = useEditor((s) => s.updateTabContent);
  const markTabSaved = useEditor((s) => s.markTabSaved);
  const setTabSavedFlash = useEditor((s) => s.setTabSavedFlash);
  const moveTab = useEditor((s) => s.moveTab);
  const reorderTabs = useEditor((s) => s.reorderTabs);

  const activeTab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? null;

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const handleSaveRef = useRef<() => Promise<void>>(async () => {});
  const inlineProviderRef = useRef<Monaco.IDisposable | null>(null);

  // Editor settings
  const stickyScroll               = useEditorSettings((s) => s.stickyScroll);
  const inlineBlame                = useEditorSettings((s) => s.inlineBlame);
  const minimap                    = useEditorSettings((s) => s.minimap);
  const setMinimap                 = useEditorSettings((s) => s.setMinimap);
  const wordWrap                   = useEditorSettings((s) => s.wordWrap);
  const setWordWrap                = useEditorSettings((s) => s.setWordWrap);
  const bracketPairColorization    = useEditorSettings((s) => s.bracketPairColorization);
  const fontSize                   = useEditorSettings((s) => s.fontSize);
  const tabSize                    = useEditorSettings((s) => s.tabSize);
  const showCoverageHeatmap        = useEditorSettings((s) => s.showCoverageHeatmap);

  // Stable options for the side-by-side/inline diff tab. Inline object literals
  // make @monaco-editor/react call editor.updateOptions() on every render —
  // costly while a live diff streams. Memoise on fontSize so it's applied once.
  // 'advanced' diff algorithm was dropped: it recomputes too slowly for a diff
  // that updates several times a second mid-stream; the default is far cheaper.
  const diffOptions = useMemo(
    () => ({
      readOnly: true,
      renderSideBySide: false,
      hideUnchangedRegions: {
        enabled: true,
        revealLineCount: 3,
        minimumLineCount: 3,
        contextLineCount: 3
      },
      originalEditable: false,
      renderMarginRevertIcon: false,
      fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
      fontSize,
      lineHeight: 1.55,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderLineHighlight: 'none' as const,
      padding: { top: 12, bottom: 12 },
      renderIndicators: true,
      scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 }
    }),
    [fontSize]
  );

  // Stable options for the primary code editor. Same rationale as diffOptions:
  // a fresh literal each render makes @monaco-editor/react call updateOptions()
  // on every keystroke (onChange → store → re-render). Memoise on the settings
  // it reads so it only re-applies when one actually changes.
  const editorReadOnly = activeTab?.readOnly ?? false;
  const editorOptions = useMemo(
    () => ({
      minimap: { enabled: minimap, scale: 1, maxColumn: 80 },
      stickyScroll: { enabled: stickyScroll },
      fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
      fontSize,
      lineHeight: 1.55,
      padding: { top: 12, bottom: 12 },
      scrollBeyondLastLine: false,
      renderLineHighlight: 'gutter' as const,
      cursorBlinking: 'smooth' as const,
      smoothScrolling: true,
      bracketPairColorization: { enabled: bracketPairColorization },
      readOnly: editorReadOnly,
      wordWrap: (wordWrap ? 'on' : 'off') as 'on' | 'off',
      glyphMargin: true,
      folding: true,
      lineNumbersMinChars: 3,
      tabSize,
      insertSpaces: true,
      scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 }
    }),
    [minimap, stickyScroll, fontSize, bracketPairColorization, editorReadOnly, wordWrap, tabSize]
  );

  // Blame decoration state (git inline blame)
  const blameDecorationRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const blameTimerRef      = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blameListenerRef   = useRef<Monaco.IDisposable | null>(null);

  // AI blame glyph decorations
  const aiBlameDecRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  // Coverage heatmap decorations
  const coverageDecRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  // Debug: breakpoint + paused-line decorations
  const debugBpDecRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const debugPausedDecRef = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  // Debug store selectors (stable refs — only re-render when relevant paths change)
  const debugBreakpoints = useDebug((s) => s.breakpoints);
  const debugFrames = useDebug((s) => s.frames);
  const debugActiveFrameId = useDebug((s) => s.activeFrameId);
  const debugSession = useDebug((s) => s.session);

  // Inline AI — Cmd+K overlay
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);

  // Missing language server banner — shown when main detects an absent server.
  const [missingServer, setMissingServer] = useState<LspMissingServerHint | null>(null);
  useEffect(() => {
    return window.api.lsp.onMissingServer((hint) => setMissingServer(hint));
  }, []);

  // Diagnostics pill — count of error + warning markers for the open file.
  const [diagCounts, setDiagCounts] = useState<{ errors: number; warnings: number }>({
    errors: 0,
    warnings: 0,
  });
  const diagSubRef = useRef<Monaco.IDisposable | null>(null);
  const [editorReady, setEditorReady] = useState(false);

  // ── Discord Rich Presence reporter — only the active pane reports. ──────────
  const activePaneId = useEditor((s) => s.activePaneId);
  useEffect(() => {
    if (pane.id !== activePaneId) return;
    const editor = editorRef.current;
    const isFile = activeTab && (activeTab.kind === undefined || activeTab.kind === 'file');
    if (!editor || !isFile || !activeTab) {
      window.api?.editor?.reportActive?.(null);
      return;
    }
    const send = (): void => {
      const model = editor.getModel();
      const pos = editor.getPosition();
      window.api?.editor?.reportActive?.({
        path: activeTab.path,
        languageId: activeTab.language,
        line: pos?.lineNumber ?? 1,
        column: pos?.column ?? 1,
        lineCount: model?.getLineCount() ?? 1,
        errorCount: diagCounts.errors,
      });
    };
    send();
    let t: ReturnType<typeof setTimeout> | null = null;
    const sub = editor.onDidChangeCursorPosition(() => {
      if (t) return;
      t = setTimeout(() => { t = null; send(); }, 900);
    });
    return () => { sub.dispose(); if (t) clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePaneId, pane.id, pane.activeTabId, activeTab?.path, activeTab?.language, diagCounts.errors, editorReady]);

  // Re-subscribe when tab changes so the pill reflects the active file.
  useEffect(() => {
    diagSubRef.current?.dispose();
    diagSubRef.current = null;
    setDiagCounts({ errors: 0, warnings: 0 });

    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    diagSubRef.current = subscribeDiagnostics(editor, monaco, (markers) => {
      let errors = 0;
      let warnings = 0;
      for (const m of markers) {
        if (m.severity === monaco.MarkerSeverity.Error) errors++;
        else if (m.severity === monaco.MarkerSeverity.Warning) warnings++;
      }
      setDiagCounts({ errors, warnings });
    });

    return () => {
      diagSubRef.current?.dispose();
      diagSubRef.current = null;
    };
    // Keyed on tab identity — not on content. Re-subscribing on every
    // keystroke would be wasteful; Monaco fires onDidChangeMarkers anyway.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.activeTabId]);

  // Drag state: which tab is being dragged over in this strip
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [stripDragOver, setStripDragOver] = useState(false);

  const handleSave = useCallback(async () => {
    if (!activeTab) return;
    try {
      await window.api.editor.saveFile(activeTab.path, activeTab.content);
      markTabSaved(activeTab.id);
      setTabSavedFlash(activeTab.id, true);
      setTimeout(() => setTabSavedFlash(activeTab.id, false), 1000);
    } catch { /* stays dirty */ }
  }, [activeTab, markTabSaved, setTabSavedFlash]);

  useEffect(() => { handleSaveRef.current = handleSave; }, [handleSave]);

  // Sync editor setting changes to the live Monaco instance.
  useEffect(() => {
    editorRef.current?.updateOptions({
      stickyScroll: { enabled: stickyScroll },
      minimap: { enabled: minimap, scale: 1, maxColumn: 80 },
      wordWrap: wordWrap ? 'on' : 'off',
      bracketPairColorization: { enabled: bracketPairColorization },
      fontSize,
      tabSize
    });
  }, [stickyScroll, minimap, wordWrap, bracketPairColorization, fontSize, tabSize]);

  // Inline blame — wire/unwire on toggle or active-tab change.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;

    blameListenerRef.current?.dispose();
    blameListenerRef.current = null;
    blameDecorationRef.current?.clear();
    if (blameTimerRef.current !== null) clearTimeout(blameTimerRef.current);

    if (!inlineBlame || !editor || !monaco || !activeTab) return;

    const filePath = activeTab.path;

    function scheduleBlame(): void {
      if (!editor || !monaco) return;
      if (blameTimerRef.current !== null) clearTimeout(blameTimerRef.current);
      blameTimerRef.current = setTimeout(async () => {
        const line = editor.getPosition()?.lineNumber;
        if (!line) return;
        const result = await window.api.git.blameLine(filePath, line).catch(() => null);
        blameDecorationRef.current?.clear();
        if (!result?.author) return;
        const label = [
          result.author,
          result.authorTime ? relativeTime(result.authorTime) : '',
          result.summary ? result.summary.slice(0, 40) : ''
        ].filter(Boolean).join(' • ');
        blameDecorationRef.current = editor.createDecorationsCollection([{
          range: new monaco.Range(line, 1, line, 1),
          options: {
            after: { content: `  ${label}`, inlineClassName: 'vlm-blame-decoration' },
            isWholeLine: false
          }
        }]);
      }, 200);
    }

    scheduleBlame();
    blameListenerRef.current = editor.onDidChangeCursorPosition(scheduleBlame);

    return () => {
      blameListenerRef.current?.dispose();
      blameListenerRef.current = null;
      if (blameTimerRef.current !== null) clearTimeout(blameTimerRef.current);
      blameDecorationRef.current?.clear();
    };
    // `activeTab` is intentionally excluded: keyed on tab identity (pane.activeTabId), not
    // tab content. Including `activeTab` would re-wire the cursor listener on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineBlame, pane.activeTabId]);

  // AI blame glyph — fire on tab change; cleared on unmount.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    aiBlameDecRef.current?.clear();
    if (!editor || !monaco || !activeTab) return;

    const filePath = activeTab.path;

    window.api.chat.getAIAuthorshipForFile(filePath)
      .then((entries: AIAuthorshipEntry[]) => {
        if (!editor || entries.length === 0) return;
        const decorations: Monaco.editor.IModelDeltaDecoration[] = entries.map((e) => ({
          range: new monaco.Range(e.line, 1, e.line, 1),
          options: {
            glyphMarginClassName: 'vlm-ai-blame-glyph',
            glyphMarginHoverMessage: {
              value: `**AI edit** — session \`${e.sessionId.slice(0, 8)}\`, turn ${e.turnIndex}, model \`${e.model}\``
            }
          }
        }));
        aiBlameDecRef.current = editor.createDecorationsCollection(decorations);
      })
      .catch(() => { /* no chat persistence or IPC unavailable */ });

    return () => {
      aiBlameDecRef.current?.clear();
    };
    // `activeTab` excluded intentionally: keyed on tab identity, not content.
    // Re-fetching AI authorship on every keystroke would thrash IPC.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.activeTabId]);

  // Coverage heatmap — redraw when toggle changes or active tab changes.
  useEffect(() => {
    coverageDecRef.current?.clear();
    if (!showCoverageHeatmap || !editorRef.current || !monacoRef.current || !activeTab) return;

    const editor = editorRef.current;
    const monaco = monacoRef.current;

    // Dispatch an IPC call to get per-file coverage if available.
    window.api.coverage?.getFileCoverage(activeTab.path)
      .then((fileCov) => {
        if (!fileCov || !editor) return;
        const decs: Monaco.editor.IModelDeltaDecoration[] = [];
        const model = editor.getModel();
        if (!model) return;
        const lineCount = model.getLineCount();

        const uncoveredSet = new Set(fileCov.uncoveredLines);
        const partialSet = new Set(fileCov.partiallyCovered);

        for (let ln = 1; ln <= lineCount; ln++) {
          let cls: string;
          if (uncoveredSet.has(ln)) {
            cls = 'vlm-cov-line is-uncovered';
          } else if (partialSet.has(ln)) {
            cls = 'vlm-cov-line is-partial';
          } else {
            cls = 'vlm-cov-line is-covered';
          }
          decs.push({
            range: new monaco.Range(ln, 1, ln, 1),
            options: { linesDecorationsClassName: cls, isWholeLine: false }
          });
        }
        coverageDecRef.current = editor.createDecorationsCollection(decs);
      })
      .catch(() => { /* coverage IPC not wired yet */ });

    return () => {
      coverageDecRef.current?.clear();
    };
    // `activeTab` excluded intentionally: keyed on tab identity, not content.
    // Re-fetching coverage on every keystroke would thrash IPC and redraw all decorations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCoverageHeatmap, pane.activeTabId]);

  // Debug: breakpoint glyph decorations — redrawn when breakpoints change for this file.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    debugBpDecRef.current?.clear();
    if (!editor || !monaco || !activeTab) return;

    const fileBps = debugBreakpoints.get(activeTab.path) ?? [];
    if (fileBps.length === 0) return;

    debugBpDecRef.current = editor.createDecorationsCollection(
      fileBps.map((bp) => ({
        range: new monaco.Range(bp.line, 1, bp.line, 1),
        options: {
          glyphMarginClassName: bp.enabled
            ? 'vlm-debug-breakpoint'
            : 'vlm-debug-breakpoint-disabled',
          glyphMarginHoverMessage: { value: `Breakpoint — line ${bp.line}` },
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      }))
    );
    return () => { debugBpDecRef.current?.clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debugBreakpoints, pane.activeTabId]);

  // Debug: paused-line decoration — highlight the current execution line.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    debugPausedDecRef.current?.clear();
    if (!editor || !monaco || !activeTab || debugSession.status !== 'paused') return;

    const activeFrame = debugFrames.find((f) => f.id === debugActiveFrameId);
    if (!activeFrame?.filePath || activeFrame.filePath !== activeTab.path) return;

    const line = activeFrame.line;
    debugPausedDecRef.current = editor.createDecorationsCollection([{
      range: new monaco.Range(line, 1, line, 1),
      options: {
        isWholeLine: true,
        className: 'vlm-debug-paused-line',
        glyphMarginClassName: 'vlm-debug-paused-glyph',
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    }]);

    // Auto-scroll to the paused line.
    editor.revealLineInCenter(line);

    return () => { debugPausedDecRef.current?.clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debugActiveFrameId, debugSession.status, pane.activeTabId]);

  // Debug: listen for vlm:debug-goto events to navigate to a file+line.
  useEffect(() => {
    function onGoto(e: Event): void {
      const evt = e as CustomEvent<{ filePath: string; line: number }>;
      if (!activeTab || evt.detail.filePath !== activeTab.path) return;
      const editor = editorRef.current;
      if (!editor) return;
      editor.revealLineInCenter(evt.detail.line);
      editor.setPosition({ lineNumber: evt.detail.line, column: 1 });
    }
    window.addEventListener('vlm:debug-goto', onGoto);
    return () => window.removeEventListener('vlm:debug-goto', onGoto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.activeTabId]);

  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setEditorReady(true);
    ensureTheme(monaco);
    monaco.editor.setTheme('vellum-dark');

    // ── Vellum context-menu actions + diagnostics code actions ──────────────
    registerVellumActions(editor);
    attachDiagnosticsActions(editor, monaco);

    // Seed the diagnostics pill subscription for the first tab (the useEffect
    // below fires after mount but editorRef may not be set yet at that point).
    diagSubRef.current?.dispose();
    diagSubRef.current = subscribeDiagnostics(editor, monaco, (markers) => {
      let errors = 0;
      let warnings = 0;
      for (const m of markers) {
        if (m.severity === monaco.MarkerSeverity.Error) errors++;
        else if (m.severity === monaco.MarkerSeverity.Warning) warnings++;
      }
      setDiagCounts({ errors, warnings });
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void handleSaveRef.current();
    });

    // ── Debug: glyph margin click → toggle breakpoint ────────────────────────
    // onMouseDown fires before onMouseUp so we get fast response; we check
    // that the click is in the glyph margin area (GUTTER_GLYPH_MARGIN = 2).
    editor.onMouseDown((e) => {
      if (e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
          e.target.type !== monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) return;
      const line = e.target.position?.lineNumber;
      if (!line) return;

      const filePath = editor.getModel()?.uri.fsPath;
      if (!filePath) return;

      const currentBps = useDebug.getState().breakpoints.get(filePath) ?? [];
      const existing = currentBps.find((b) => b.line === line);

      let next;
      if (existing) {
        // Remove it.
        next = currentBps.filter((b) => b.line !== line);
      } else {
        // Add a new enabled breakpoint.
        next = [...currentBps, { filePath, line, enabled: true }];
      }

      // Optimistic update in store.
      useDebug.getState().setBreakpointsForFile(filePath, next);

      // Sync to main.
      window.api.debug.setBreakpoints(filePath, next)
        .then((verified) => useDebug.getState().setBreakpointsForFile(filePath, verified))
        .catch(() => undefined);
    });

    // ── Find (Ctrl/Cmd+F) and Find+Replace (Ctrl/Cmd+H) ─────────────────────
    // Monaco's built-in find widget handles these; we just make the trigger
    // explicit so they work regardless of focus state inside the editor.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => {
      editor.getAction('actions.find')?.run();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => {
      editor.getAction('editor.action.startFindReplaceAction')?.run();
    });

    // ── Cmd+K chord bindings ─────────────────────────────────────────────────
    // Monaco doesn't have a native chord API; we emulate it with a pending-key
    // flag. On first Ctrl+K press we set a 1-second window for the second key.
    let chordPending = false;
    let chordTimer: ReturnType<typeof setTimeout> | null = null;

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => {
      // Cmd+K is already bound to inline AI (setInlineEdit). The chord piggybacks
      // on the same trigger: if no selection exists, we enter chord mode instead
      // of showing the "select code first" toast.
      const sel = editor.getSelection();
      if (sel && !sel.isEmpty()) return; // let the existing Cmd+K AI handler fire

      if (chordTimer !== null) clearTimeout(chordTimer);
      chordPending = true;
      chordTimer = setTimeout(() => { chordPending = false; }, 1000);
    });

    // Cmd+K B — toggle inline blame
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB,
      () => {
        if (!chordPending) return;
        chordPending = false;
        if (chordTimer !== null) { clearTimeout(chordTimer); chordTimer = null; }
        useEditorSettings.getState().setInlineBlame(!useEditorSettings.getState().inlineBlame);
      }
    );

    // Cmd+K M — toggle minimap
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyM,
      () => {
        if (!chordPending) return;
        chordPending = false;
        if (chordTimer !== null) { clearTimeout(chordTimer); chordTimer = null; }
        useEditorSettings.getState().setMinimap(!useEditorSettings.getState().minimap);
      }
    );

    // Cmd+K Z — toggle word wrap
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ,
      () => {
        if (!chordPending) return;
        chordPending = false;
        if (chordTimer !== null) { clearTimeout(chordTimer); chordTimer = null; }
        useEditorSettings.getState().setWordWrap(!useEditorSettings.getState().wordWrap);
      }
    );

    const LSP_LANGUAGES = ['typescript', 'javascript', 'typescriptreact', 'javascriptreact'];
    for (const lang of LSP_LANGUAGES) {
      monaco.languages.registerDefinitionProvider(lang, {
        async provideDefinition(
          model: Monaco.editor.ITextModel,
          position: Monaco.Position
        ): Promise<Monaco.languages.Definition> {
          const filePath = model.uri.fsPath;
          try {
            const locs = await window.api.lsp.definition(filePath, position.lineNumber, position.column);
            return locs.map((loc) => ({
              uri: monaco.Uri.file(loc.path),
              range: { startLineNumber: loc.line, startColumn: loc.col, endLineNumber: loc.line, endColumn: loc.col }
            }));
          } catch { return []; }
        }
      });

      monaco.languages.registerReferenceProvider(lang, {
        async provideReferences(
          model: Monaco.editor.ITextModel,
          position: Monaco.Position
        ): Promise<Monaco.languages.Location[]> {
          const filePath = model.uri.fsPath;
          try {
            const locs = await window.api.lsp.references(filePath, position.lineNumber, position.column);
            return locs.map((loc) => ({
              uri: monaco.Uri.file(loc.path),
              range: { startLineNumber: loc.line, startColumn: loc.col, endLineNumber: loc.line, endColumn: loc.col }
            }));
          } catch { return []; }
        }
      });

      monaco.languages.registerHoverProvider(lang, {
        async provideHover(
          model: Monaco.editor.ITextModel,
          position: Monaco.Position
        ): Promise<Monaco.languages.Hover | null> {
          const filePath = model.uri.fsPath;
          try {
            const info = await window.api.lsp.hover(filePath, position.lineNumber, position.column);
            if (!info) return null;
            const contents: Monaco.IMarkdownString[] = [
              { value: '```typescript\n' + info.displayString + '\n```', isTrusted: true }
            ];
            if (info.documentation) contents.push({ value: info.documentation });
            return { contents };
          } catch { return null; }
        }
      });

      monaco.languages.registerRenameProvider(lang, {
        async provideRenameEdits(
          model: Monaco.editor.ITextModel,
          position: Monaco.Position,
          newName: string
        ): Promise<Monaco.languages.WorkspaceEdit> {
          const filePath = model.uri.fsPath;
          try {
            const edits = await window.api.lsp.rename(filePath, position.lineNumber, position.column, newName);
            if (edits.length === 0) return { edits: [] };
            const workspaceEdit: Monaco.languages.WorkspaceEdit = { edits: [] };
            for (const loc of edits) {
              workspaceEdit.edits.push({
                resource: monaco.Uri.file(loc.path),
                versionId: undefined,
                textEdit: {
                  range: { startLineNumber: loc.line, startColumn: loc.col, endLineNumber: loc.line, endColumn: loc.col + loc.length },
                  text: newName
                }
              });
            }
            return workspaceEdit;
          } catch { return { edits: [] }; }
        }
      });
    }

    // ── Snippet completion provider ───────────────────────────────────────────
    // Single registration for '*' covers all languages; per-entry scope
    // filtering happens inside provideCompletionItems at call time.
    monaco.languages.registerCompletionItemProvider('*', {
      triggerCharacters: [],
      async provideCompletionItems(
        model: Monaco.editor.ITextModel,
        position: Monaco.Position
      ): Promise<Monaco.languages.CompletionList> {
        let snippets: import('@shared/types').SnippetEntry[];
        try {
          snippets = await window.api.snippets.list();
        } catch {
          return { suggestions: [] };
        }

        const linePrefix = model.getValueInRange({
          startLineNumber: position.lineNumber,
          startColumn: 1,
          endLineNumber: position.lineNumber,
          endColumn: position.column
        });
        const word = linePrefix.split(/\s+/).pop() ?? '';
        const langId = model.getLanguageId();

        const suggestions = snippets
          .filter((s) => !s.scope?.length || s.scope.includes(langId))
          .filter((s) => word === '' || s.prefix.startsWith(word))
          .map((s): Monaco.languages.CompletionItem => ({
            label: s.prefix,
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: s.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            documentation: s.description,
            detail: 'Vellum snippet',
            range: {
              startLineNumber: position.lineNumber,
              startColumn: position.column - word.length,
              endLineNumber: position.lineNumber,
              endColumn: position.column
            }
          }));

        return { suggestions };
      }
    });

    // ── Tab inline completions ────────────────────────────────────────────────
    // Enabled via editor.updateOptions; Monaco owns Tab/Esc/Ctrl+→ keybindings
    // once inlineSuggest is active. We only register the provider + acceptance
    // telemetry command.
    editor.updateOptions({
      inlineSuggest: { enabled: true, mode: 'subword' }
    });

    let inflightAc: AbortController | null = null;

    inlineProviderRef.current?.dispose();
    inlineProviderRef.current = monaco.languages.registerInlineCompletionsProvider('*', {
      async provideInlineCompletions(
        model: Monaco.editor.ITextModel,
        position: Monaco.Position,
        _ctx: Monaco.languages.InlineCompletionContext,
        token: Monaco.CancellationToken
      ): Promise<Monaco.languages.InlineCompletions<Monaco.languages.InlineCompletion>> {
        // Cancel any previous in-flight request.
        inflightAc?.abort();
        const ac = new AbortController();
        inflightAc = ac;

        // Debounce 80ms — avoids a request on every keystroke.
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
        if (token.isCancellationRequested || ac.signal.aborted) return { items: [] };

        const prefixLines = Math.min(50, position.lineNumber - 1);
        const prefixStartLine = position.lineNumber - prefixLines;
        const prefix = model.getValueInRange({
          startLineNumber: prefixStartLine,
          startColumn: 1,
          endLineNumber: position.lineNumber,
          endColumn: position.column
        });

        const suffixEndLine = Math.min(model.getLineCount(), position.lineNumber + 10);
        const suffixEndCol = model.getLineMaxColumn(suffixEndLine);
        const suffix = model.getValueInRange({
          startLineNumber: position.lineNumber,
          startColumn: position.column,
          endLineNumber: suffixEndLine,
          endColumn: suffixEndCol
        });

        let response: TabResponse | null;
        try {
          response = await window.api.tab.complete({
            path: model.uri.fsPath,
            language: model.getLanguageId(),
            offset: model.getOffsetAt(position),
            prefix,
            suffix
          });
        } catch {
          return { items: [] };
        }

        if (!response || token.isCancellationRequested || ac.signal.aborted) {
          return { items: [] };
        }

        return {
          items: [{
            insertText: response.text,
            range: new monaco.Range(
              position.lineNumber,
              position.column,
              position.lineNumber,
              position.column
            ),
            command: {
              id: 'vellum.tab.accepted',
              title: 'Accept Tab Completion',
              arguments: [response]
            }
          }]
        };
      },
      freeInlineCompletions(): void { /* nothing to free */ }
    });

    // ── Inline AI — Cmd+K ───────────────────────────────────────────────────
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => {
      const sel = editor.getSelection();
      if (!sel || sel.isEmpty()) {
        // Dispatch a toast via custom event so we don't create a circular import
        // to the toast store here. The toast listener in the app root handles it.
        window.dispatchEvent(new CustomEvent('vlm:toast', {
          detail: { tone: 'info', message: 'Select code first to edit with Cmd+K' }
        }));
        return;
      }
      setInlineEdit({ editor, monaco, selection: sel });
    });

    // ── Run selection in terminal ────────────────────────────────────────────
    editor.addAction({
      id: 'vellum.runInTerminal',
      label: 'Run in Terminal',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.5,
      run(ed) {
        const selection = ed.getSelection();
        if (!selection) return;
        const model = ed.getModel();
        if (!model) return;
        const text = model.getValueInRange(selection).trim();
        if (!text) return;

        // Import terminal store lazily to avoid circular dep at module level.
        import('@/stores/terminal').then(({ useTerminal }) => {
          const { activeId } = useTerminal.getState();
          if (!activeId) return;
          void window.api.terminal.write(activeId, text + '\n');
        }).catch(() => { /* store unavailable */ });
      }
    });
  }, [setInlineEdit]);

  // Update Monaco when active tab changes
  useEffect(() => {
    if (!editorRef.current || !monacoRef.current || !activeTab) return;
    // Diff tabs own a separate <DiffEditor> instance — never push their content
    // into the hidden file editor.
    if (activeTab.kind === 'diff') return;
    const currentValue = editorRef.current.getValue();
    if (currentValue !== activeTab.content) {
      editorRef.current.setValue(activeTab.content);
    }
    // `activeTab` excluded intentionally: keyed on tab identity, not content.
    // Including it would call setValue on every keystroke, resetting cursor position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.activeTabId]);

  // Goto-line listener — fires when the GotoLineOverlay dispatches `vlm:goto-line`.
  useEffect(() => {
    function onGotoLine(e: Event): void {
      const detail = (e as CustomEvent<{ line: number }>).detail;
      const editor = editorRef.current;
      if (!editor || typeof detail?.line !== 'number') return;
      editor.revealLineInCenter(detail.line);
      editor.setPosition({ lineNumber: detail.line, column: 1 });
      editor.focus();
    }
    window.addEventListener('vlm:goto-line', onGotoLine);
    return () => window.removeEventListener('vlm:goto-line', onGotoLine);
  }, []);

  // Diagnostics bridge (only registered once globally — skip if another pane already registered)
  const diagnosticsRegistered = useRef(false);
  useEffect(() => {
    if (diagnosticsRegistered.current) return;
    diagnosticsRegistered.current = true;
    return window.api.diagnostics.onRequest((req: DiagnosticsRequestPayload) => {
      const monaco = monacoRef.current;
      if (!monaco) {
        void window.api.diagnostics.respond({ id: req.id, markers: [] });
        return;
      }
      const allMarkers = monaco.editor.getModelMarkers({});
      const filtered = req.pathFilter
        ? allMarkers.filter((m) => m.resource.path.includes(req.pathFilter!))
        : allMarkers;
      const diagnostics = filtered.map((m) => ({
        path: m.resource.path,
        line: m.startLineNumber,
        col: m.startColumn,
        severity: (
          m.severity === monaco.MarkerSeverity.Error ? 'error'
          : m.severity === monaco.MarkerSeverity.Warning ? 'warning'
          : m.severity === monaco.MarkerSeverity.Info ? 'info'
          : 'hint'
        ) as 'error' | 'warning' | 'info' | 'hint',
        message: m.message,
        ...(m.code ? { code: typeof m.code === 'object' ? String(m.code.value) : String(m.code) } : {})
      }));
      void window.api.diagnostics.respond({ id: req.id, markers: diagnostics });
    });
  }, []);

  // ── Outline jump ─────────────────────────────────────────────────────────
  // OutlinePanel broadcasts 'vlm:outline-jump' with { line }; the active pane
  // receives it and scrolls Monaco to the symbol's start line.
  useEffect(() => {
    if (!isActive) return;
    const handler = (e: Event): void => {
      const { line } = (e as CustomEvent<{ line: number }>).detail;
      const editor = editorRef.current;
      if (!editor) return;
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.focus();
    };
    window.addEventListener('vlm:outline-jump', handler);
    return () => window.removeEventListener('vlm:outline-jump', handler);
  }, [isActive]);

  // ── Drag helpers ─────────────────────────────────────────
  function handleTabDragStart(e: DragEvent<HTMLButtonElement>, tab: EditorTab): void {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `${tab.id}|${pane.id}`);
  }

  function handleTabDragOver(e: DragEvent<HTMLButtonElement>, tabId: string): void {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverTabId(tabId);
    setStripDragOver(false);
  }

  function handleTabDrop(e: DragEvent<HTMLButtonElement>, targetTabId: string): void {
    e.preventDefault();
    setDragOverTabId(null);
    const data = e.dataTransfer.getData('text/plain');
    if (!data) return;
    const parts = data.split('|');
    const srcTabId = parts[0] ?? '';
    const srcPaneId = parts[1] ?? '';
    if (srcPaneId !== pane.id) {
      // Cross-pane move
      moveTab(srcTabId, srcPaneId, pane.id);
    } else if (srcTabId !== targetTabId) {
      // Reorder within pane
      const currentIds = pane.tabs.map((t) => t.id);
      const fromIdx = currentIds.indexOf(srcTabId);
      const toIdx = currentIds.indexOf(targetTabId);
      if (fromIdx !== -1 && toIdx !== -1) {
        const next = [...currentIds];
        next.splice(fromIdx, 1);
        next.splice(toIdx, 0, srcTabId);
        reorderTabs(pane.id, next);
      }
    }
  }

  function handleStripDrop(e: DragEvent<HTMLDivElement>): void {
    e.preventDefault();
    setStripDragOver(false);
    const data = e.dataTransfer.getData('text/plain');
    if (!data) return;
    const parts2 = data.split('|');
    const srcTabId = parts2[0] ?? '';
    const srcPaneId = parts2[1] ?? '';
    if (srcPaneId !== pane.id) {
      moveTab(srcTabId, srcPaneId, pane.id);
    }
  }

  return (
    <div
      className={cn('vlm-editor-pane flex h-full flex-col overflow-hidden bg-bg-base', isActive && 'is-active-pane')}
      onClick={() => { if (!isActive) setActivePane(pane.id); }}
    >
      {/* Tab strip */}
      {pane.tabs.length > 0 && (
        <div
          className={cn(
            'flex h-9 shrink-0 items-end overflow-x-auto border-b border-border-faint bg-bg-surface scrollbar-hide',
            stripDragOver && 'bg-bg-elevated'
          )}
          onDragOver={(e) => { e.preventDefault(); setStripDragOver(true); }}
          onDragLeave={() => setStripDragOver(false)}
          onDrop={handleStripDrop}
        >
          {pane.tabs.map((tab) => (
            <TabChip
              key={tab.id}
              tab={tab}
              paneId={pane.id}
              active={tab.id === pane.activeTabId}
              isPinned={pinnedPaths.has(tab.path)}
              onActivate={() => { setActivePane(pane.id); setActiveTab(tab.id); }}
              onClose={() => closeTab(tab.id)}
              onDragStart={(e) => handleTabDragStart(e, tab)}
              onDragOver={(e) => handleTabDragOver(e, tab.id)}
              onDrop={(e) => handleTabDrop(e, tab.id)}
              onDragLeave={() => setDragOverTabId(null)}
              isDragOver={dragOverTabId === tab.id}
            />
          ))}
        </div>
      )}

      {/* Breadcrumbs — file tabs only */}
      {activeTab && activeTab.kind !== 'virtual' && activeTab.kind !== 'diff' && (
        <Breadcrumbs filePath={activeTab.path} editor={editorRef.current} />
      )}

      {/* Editor area — virtual tabs bypass Monaco entirely */}
      {activeTab?.kind === 'virtual' && activeTab.path === 'virtual:settings' ? (
        <div className="flex-1 overflow-hidden">
          <SettingsContent onClose={() => closeTab(activeTab.id)} />
        </div>
      ) : activeTab?.kind === 'diff' ? (
        <div className="relative flex-1 overflow-hidden">
          <DiffEditor
            height="100%"
            language={activeTab.language || detectLanguage(activeTab.path.replace(/^diff:/, ''))}
            original={activeTab.original}
            modified={activeTab.content}
            theme="vellum-dark"
            beforeMount={ensureTheme}
            options={diffOptions}
          />
        </div>
      ) : activeTab ? (
        <div className="relative flex-1 overflow-hidden">
          {missingServer && (
            <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 border-b border-border-faint bg-bg-elevated px-4 py-2 text-xs text-text-muted">
              <span>
                <span className="font-semibold text-text-base">{missingServer.languageName}</span>
                {' language server not detected. Install with '}
                <code className="rounded bg-bg-base px-1 py-0.5 font-mono text-[11px]">
                  {missingServer.installHint}
                </code>
              </span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setMissingServer(null)}
                className="ml-auto shrink-0 rounded p-0.5 hover:bg-bg-base"
              >
                <Icons.X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <MonacoEditor
            height="100%"
            language={activeTab.language || detectLanguage(activeTab.path)}
            value={activeTab.content}
            theme="vellum-dark"
            onMount={handleEditorMount}
            onChange={(value) => {
              if (value !== undefined && activeTab) updateTabContent(activeTab.id, value);
            }}
            options={editorOptions}
          />

          {/* Diagnostics status pill — bottom-left corner */}
          {(diagCounts.errors > 0 || diagCounts.warnings > 0) && (
            <button
              type="button"
              title="Run Ask Vellum to fix from the editor context menu (right-click or Cmd+.)"
              aria-label={`${diagCounts.errors} errors, ${diagCounts.warnings} warnings — Ask Vellum to fix`}
              className={cn('vlm-editor-diag-pill', diagCounts.errors > 0 && 'has-errors')}
              onClick={() => {
                // Trigger Monaco's code-action menu at the current cursor position.
                editorRef.current?.getAction('editor.action.quickFix')?.run();
              }}
            >
              <span className="vlm-editor-diag-pill__dot" aria-hidden="true" />
              {diagCounts.errors > 0 && (
                <span>{diagCounts.errors} error{diagCounts.errors !== 1 ? 's' : ''}</span>
              )}
              {diagCounts.errors > 0 && diagCounts.warnings > 0 && (
                <span aria-hidden="true">·</span>
              )}
              {diagCounts.warnings > 0 && (
                <span>{diagCounts.warnings} warning{diagCounts.warnings !== 1 ? 's' : ''}</span>
              )}
            </button>
          )}

          {/* Minimap toggle chip — bottom-right corner */}
          <button
            type="button"
            title={minimap ? 'Hide minimap (Ctrl+K M)' : 'Show minimap (Ctrl+K M)'}
            aria-label={minimap ? 'Hide minimap' : 'Show minimap'}
            onClick={() => setMinimap(!minimap)}
            className={cn('vlm-editor-minimap-chip', minimap && 'is-active')}
          >
            <Icons.Map className="h-2.5 w-2.5" />
          </button>

          {/* Word wrap toggle chip — bottom-right corner, to the left of minimap */}
          <button
            type="button"
            title={wordWrap ? 'Disable word wrap (Ctrl+K Z)' : 'Enable word wrap (Ctrl+K Z)'}
            aria-label={wordWrap ? 'Disable word wrap' : 'Enable word wrap'}
            onClick={() => setWordWrap(!wordWrap)}
            className={cn('vlm-editor-minimap-chip vlm-editor-wrap-chip', wordWrap && 'is-active')}
          >
            <Icons.WrapText className="h-2.5 w-2.5" />
          </button>

          {inlineEdit && (
            <InlineEditOverlay
              state={inlineEdit}
              onDismiss={() => setInlineEdit(null)}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <div className="flex flex-col items-center gap-2 text-center">
            <span
              className="font-display text-[22px] font-semibold tracking-[-0.02em] text-text-muted"
              style={{ fontFamily: 'var(--font-display, "Geist Variable", sans-serif)' }}
            >
              Bir dosya aç
            </span>
            <span className="vlm-mono-caps text-text-muted">Soldaki ağaçtan seç</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// EditorPane — root multi-pane container
// ============================================================

export function EditorPane(): ReactElement {
  const panes = useEditor((s) => s.panes);
  const activePaneId = useEditor((s) => s.activePaneId);
  const closePane = useEditor((s) => s.closePane);

  // Per-pane widths (percentage-based, normalised to 100%)
  const [paneWidths, setPaneWidths] = useState<number[]>([]);

  // Sync paneWidths when panes count changes
  useEffect(() => {
    setPaneWidths((prev) => {
      if (prev.length === panes.length) return prev;
      const equal = 100 / panes.length;
      return panes.map((_, i) => prev[i] ?? equal);
    });
  }, [panes.length]);

  if (panes.length === 0) return <div className="flex h-full flex-col bg-bg-base" />;

  if (panes.length === 1) {
    const singlePane = panes[0];
    if (!singlePane) return <div className="flex h-full flex-col bg-bg-base" />;
    return (
      <MonacoPane
        key={singlePane.id}
        pane={singlePane}
        isActive={true}
      />
    );
  }

  // Multi-pane: side-by-side with ResizeHandles
  const totalWidth = paneWidths.reduce((a, b) => a + b, 0) || 100;

  return (
    <div className="flex h-full flex-row overflow-hidden">
      {panes.map((pane, idx) => {
        const widthPct = ((paneWidths[idx] ?? 100 / panes.length) / totalWidth) * 100;
        return (
          <div
            key={pane.id}
            className="relative flex h-full flex-col overflow-hidden"
            style={{ width: `${widthPct}%`, minWidth: 180 }}
          >
            {/* Close pane button (only when > 1 pane) */}
            <button
              type="button"
              title="Close pane"
              aria-label="Close pane"
              onClick={() => closePane(pane.id)}
              className="absolute right-2 top-1 z-10 grid h-5 w-5 place-items-center rounded text-text-muted opacity-0 transition-opacity hover:bg-bg-overlay hover:text-text-primary hover:opacity-100 focus:opacity-100"
              style={{ top: '8px' }}
            >
              <X className="h-3 w-3" />
            </button>

            <MonacoPane
              pane={pane}
              isActive={pane.id === activePaneId}
            />

            {/* ResizeHandle between panes (not after last) */}
            {idx < panes.length - 1 && (
              <div className="absolute right-0 top-0 h-full">
                <ResizeHandle
                  orientation="vertical"
                  value={paneWidths[idx] ?? widthPct}
                  min={120}
                  max={2000}
                  onChange={(next) => {
                    setPaneWidths((prev) => {
                      const next2 = [...prev];
                      const delta = next - (next2[idx] ?? widthPct);
                      next2[idx] = next;
                      next2[idx + 1] = Math.max(120, (next2[idx + 1] ?? widthPct) - delta);
                      return next2;
                    });
                  }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
