import {
  useEffect,
  useCallback,
  useRef,
  useState,
  useMemo,
  type ReactElement,
  type KeyboardEvent,
  type DragEvent,
  type MouseEvent
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { File, Folder, FolderOpen, RefreshCw, ChevronRight, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { useEditor, selectActiveTabId } from '@/stores/editor';
import { useLayout } from '@/stores/layout';
import { useGit } from '@/stores/git';
import type { FileTreeEntry, GitFileStatus } from '@shared/types';
import { TreeContextMenu, type ContextMenuAction } from './TreeContextMenu';

// The preload's listFiles is typed as FileTreeEntry[] but the WorkspaceService
// returns objects with `isDirectory: boolean`. We handle both shapes here.
type RawFileEntry = { name: string; path: string; isDirectory?: boolean; type?: 'file' | 'dir' };

function toFileTreeEntry(r: RawFileEntry): FileTreeEntry {
  const isDir = r.type ? r.type === 'dir' : (r.isDirectory ?? false);
  return { name: r.name, path: r.path, type: isDir ? 'dir' : 'file' };
}

// ============================================================
// Helpers
// ============================================================

function isHidden(name: string): boolean {
  return name.startsWith('.');
}

/** Resolve the parent directory of a path. */
function parentDir(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/$/, '');
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '.' : norm.slice(0, idx);
}

/** Join two path segments using forward-slash. */
function joinPath(...parts: string[]): string {
  return parts
    .map((p, i) => (i === 0 ? p.replace(/\/$/, '') : p.replace(/^\//, '').replace(/\/$/, '')))
    .filter(Boolean)
    .join('/');
}

// ============================================================
// Flat row types
// ============================================================

/** A normal file/directory row derived from a FileTreeEntry. */
interface EntryRow {
  kind: 'entry';
  entry: FileTreeEntry;
  depth: number;
}

/** The inline create input row (new file / new folder). */
interface InlineCreateRow {
  kind: 'inline-create';
  parentPath: string;
  createKind: 'file' | 'dir';
  depth: number;
}

type FlatRow = EntryRow | InlineCreateRow;

// ============================================================
// flattenTree
// ============================================================

/**
 * Produces the flat list of rows that the virtualizer will render.
 * Recursively includes children of expanded directories and inserts
 * the inline-create row immediately after a directory's last child.
 */
function flattenTree(
  entries: FileTreeEntry[],
  depth: number,
  expanded: Record<string, boolean>,
  showHidden: boolean,
  inlineCreate: { parentPath: string; kind: 'file' | 'dir' } | null,
  out: FlatRow[]
): void {
  for (const entry of entries) {
    if (!showHidden && isHidden(entry.name)) continue;
    out.push({ kind: 'entry', entry, depth });
    if (entry.type === 'dir' && expanded[entry.path]) {
      const children = entry.children ?? [];
      flattenTree(children, depth + 1, expanded, showHidden, inlineCreate, out);
      // Inline-create row goes at the end of this directory's expanded block.
      if (inlineCreate && inlineCreate.parentPath === entry.path) {
        out.push({ kind: 'inline-create', parentPath: entry.path, createKind: inlineCreate.kind, depth: depth + 1 });
      }
    }
  }
}

// ============================================================
// Git badge
// ============================================================

const GIT_BADGE_LABEL: Record<GitFileStatus, string> = {
  M: 'M', A: 'A', D: 'D', U: 'U', R: 'R', '??': '?',
};

function GitBadge({ status }: { status: GitFileStatus }): ReactElement {
  return (
    <span
      className={cn(
        'vlm-tree-git-badge vlm-mono-caps shrink-0',
        status === 'M'  && 'is-modified',
        status === 'A'  && 'is-added',
        status === 'D'  && 'is-deleted',
        (status === 'U' || status === '??') && 'is-untracked',
        status === 'R'  && 'is-renamed',
      )}
      aria-label={`git: ${status}`}
    >
      {GIT_BADGE_LABEL[status]}
    </span>
  );
}

// ============================================================
// Inline rename / create input
// ============================================================

interface InlineInputProps {
  depth: number;
  defaultValue: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

function InlineInput({ depth, defaultValue, onConfirm, onCancel }: InlineInputProps): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const indentPx = 8 + depth * 12;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dotIdx = defaultValue.lastIndexOf('.');
    el.setSelectionRange(0, dotIdx > 0 ? dotIdx : defaultValue.length);
  }, [defaultValue]);

  const commit = (): void => {
    const val = inputRef.current?.value.trim() ?? '';
    if (val) onConfirm(val);
    else onCancel();
  };

  return (
    <div
      className="flex w-full items-center py-[2px]"
      style={{ paddingLeft: indentPx, paddingRight: 8 }}
    >
      <input
        ref={inputRef}
        type="text"
        defaultValue={defaultValue}
        className="vlm-tree-inline-input"
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
        }}
        onBlur={commit}
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

// ============================================================
// Context menu state (hoisted to pane level)
// ============================================================

interface ContextMenuState {
  x: number;
  y: number;
  target: FileTreeEntry | null;
}

// ============================================================
// VirtualRow — renders a single FlatRow
// ============================================================

interface VirtualRowProps {
  row: FlatRow;
  activeFilePath: string | null;
  selectedPaths: string[];
  cutPaths: string[];
  dropTarget: string | null;
  renamingPath: string | null;
  onContextMenu: (e: MouseEvent, entry: FileTreeEntry) => void;
  onSelect: (e: MouseEvent, path: string) => void;
  onDragStart: (e: DragEvent, path: string) => void;
  onDrop: (e: DragEvent, targetDir: string) => void;
  onDragOver: (e: DragEvent, path: string) => void;
  onDragLeave: () => void;
  onInlineConfirm: (name: string) => void;
  onInlineCancel: () => void;
  onRenameConfirm: (newName: string) => void;
  onRenameCancel: () => void;
  onEntryClick: (entry: FileTreeEntry) => void;
}

function VirtualRow({
  row,
  activeFilePath,
  selectedPaths,
  cutPaths,
  dropTarget,
  renamingPath,
  onContextMenu,
  onSelect,
  onDragStart,
  onDrop,
  onDragOver,
  onDragLeave,
  onInlineConfirm,
  onInlineCancel,
  onRenameConfirm,
  onRenameCancel,
  onEntryClick,
}: VirtualRowProps): ReactElement {
  // Hooks must run unconditionally and in the same order on every render —
  // so subscribe before the inline-create early-return, using an empty path
  // for the inline-create case (which discards these values anyway).
  const entryPath = row.kind === 'entry' ? row.entry.path : '';
  const expanded = useEditor((s) => s.expanded[entryPath] ?? false);
  const loading = useEditor((s) => s.loading[entryPath] ?? false);
  const fileStatus = useGit((s) => s.fileStatus);
  const dirHasChanges = useGit((s) => s.dirHasChanges);

  // Inline-create row.
  if (row.kind === 'inline-create') {
    return (
      <InlineInput
        depth={row.depth}
        defaultValue=""
        onConfirm={onInlineConfirm}
        onCancel={onInlineCancel}
      />
    );
  }

  // Entry row.
  const { entry, depth } = row;
  const isDir = entry.type === 'dir';
  const isRenaming = renamingPath === entry.path;
  const indentPx = 8 + depth * 12;

  const isActive = !isDir && activeFilePath === entry.path;
  const isSelected = selectedPaths.includes(entry.path);
  const isCut = cutPaths.includes(entry.path);
  const isDropTarget = dropTarget === entry.path;

  const gitStatus = isDir ? null : fileStatus(entry.path);
  const folderDirty = isDir ? dirHasChanges(entry.path) : false;

  if (isRenaming) {
    return (
      <InlineInput
        depth={depth}
        defaultValue={entry.name}
        onConfirm={onRenameConfirm}
        onCancel={onRenameCancel}
      />
    );
  }

  return (
    <button
      type="button"
      draggable
      onClick={(e) => { onSelect(e, entry.path); onEntryClick(entry); }}
      onContextMenu={(e) => { e.preventDefault(); onContextMenu(e, entry); }}
      onDragStart={(e) => onDragStart(e, entry.path)}
      onDragOver={(e) => { if (isDir) { e.preventDefault(); onDragOver(e, entry.path); } }}
      onDragLeave={onDragLeave}
      onDrop={(e) => { if (isDir) onDrop(e, entry.path); }}
      className={cn(
        'vlm-tree-row group relative flex w-full items-center gap-[5px] py-[2.5px] text-left text-[12.5px] leading-tight transition-colors duration-75',
        isActive
          ? 'bg-white/[0.05] text-text-primary'
          : 'text-text-secondary hover:bg-white/[0.04] hover:text-text-primary',
        isSelected && 'is-selected',
        isCut && 'is-cut',
        isDropTarget && 'is-drop-target',
        gitStatus === 'D' && 'is-deleted',
        (gitStatus === 'U' || gitStatus === '??') && 'is-untracked',
        gitStatus === 'M' && 'is-modified',
        gitStatus === 'A' && 'is-added',
      )}
      style={{ paddingLeft: indentPx, paddingRight: 8 }}
    >
      {/* Indent guides — one 1px vertical line per ancestor level */}
      {depth > 0 && (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0">
          {Array.from({ length: depth }).map((_, i) => (
            <span
              key={i}
              className="absolute inset-y-0 w-px bg-white/[0.06]"
              style={{ left: 12 + i * 12 + 6 }}
            />
          ))}
        </span>
      )}

      {/* Active left-edge marker */}
      {isActive && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-[2px]"
          style={{
            background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
            boxShadow: '0 0 6px rgba(255,255,255,0.32)'
          }}
        />
      )}

      {/* Chevron for dirs, spacer for files */}
      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-text-muted">
        {isDir ? (
          loading ? (
            <span className="h-2.5 w-2.5 animate-spin rounded-full border border-text-muted border-t-transparent" />
          ) : expanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )
        ) : null}
      </span>

      {/* Icon */}
      <span className="flex h-3.5 w-3.5 shrink-0 items-center" style={{ color: 'var(--text-tertiary)' }}>
        {isDir ? (
          expanded ? (
            <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.5} />
          ) : (
            <Folder className="h-3.5 w-3.5" strokeWidth={1.5} />
          )
        ) : (
          <File className="h-3.5 w-3.5" strokeWidth={1.5} />
        )}
      </span>

      {/* Name */}
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>

      {/* Folder rollup dot */}
      {isDir && folderDirty && (
        <span className="vlm-tree-folder-rollup-dot shrink-0" aria-hidden />
      )}

      {/* Git status glyph */}
      {gitStatus && <GitBadge status={gitStatus} />}
    </button>
  );
}

// ============================================================
// FileTreePane
// ============================================================

export function FileTreePane(): ReactElement {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const treeRoot = useEditor((s) => s.treeRoot);
  const setTreeRoot = useEditor((s) => s.setTreeRoot);
  const setChildren = useEditor((s) => s.setChildren);
  const setLoading = useEditor((s) => s.setLoading);
  const activeTabId = useEditor(selectActiveTabId);
  const showHidden = useLayout((s) => s.showHidden);
  const toggleHiddenFiles = useLayout((s) => s.toggleHiddenFiles);
  const expanded = useEditor((s) => s.expanded);
  const toggleExpanded = useEditor((s) => s.toggleExpanded);
  const openTab = useEditor((s) => s.openTab);

  const selectedPaths = useEditor((s) => s.selectedPaths);
  const setSelected = useEditor((s) => s.setSelected);
  const clipboard = useEditor((s) => s.clipboard);
  const setClipboard = useEditor((s) => s.setClipboard);
  const pasteAt = useEditor((s) => s.pasteAt);

  const hasFetchedRef = useRef(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragSrc, setDragSrc] = useState<string | null>(null);
  const [inlineCreate, setInlineCreate] = useState<{ parentPath: string; kind: 'file' | 'dir' } | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);

  const fetchRoot = useCallback(async () => {
    if (!workspaceRoot) return;
    setLoading('.', true);
    try {
      const raw = await window.api.workspace.listFiles('.', false);
      const entries: FileTreeEntry[] = (raw as RawFileEntry[]).map(toFileTreeEntry);
      setTreeRoot(entries);
      hasFetchedRef.current = true;
    } catch {
      // ignore
    } finally {
      setLoading('.', false);
    }
  }, [workspaceRoot, setTreeRoot, setLoading]);

  useEffect(() => {
    if (workspaceRoot && treeRoot.length === 0 && !hasFetchedRef.current) {
      fetchRoot();
    }
  }, [workspaceRoot, treeRoot.length, fetchRoot]);

  useEffect(() => {
    hasFetchedRef.current = false;
    setTreeRoot([]);
    setChildren('.', []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceRoot]);

  // ── Flat row list (memoized) ─────────────────────────────────

  const flatRows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    flattenTree(treeRoot, 0, expanded, showHidden, inlineCreate, out);
    return out;
  }, [treeRoot, expanded, showHidden, inlineCreate]);

  // Derive all visible entry paths (for range-select) from flatRows.
  const allVisiblePaths = useMemo(
    () => flatRows.filter((r): r is EntryRow => r.kind === 'entry').map((r) => r.entry.path),
    [flatRows]
  );

  // ── Virtualizer ──────────────────────────────────────────────

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 24,
    overscan: 8,
  });

  // Scroll renaming row into view when rename starts so it stays within the
  // overscan window even if it was near the edge.
  useEffect(() => {
    if (!renamingPath) return;
    const idx = flatRows.findIndex((r) => r.kind === 'entry' && r.entry.path === renamingPath);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: 'auto' });
  }, [renamingPath, flatRows, virtualizer]);

  // ── Selection ────────────────────────────────────────────────

  const handleSelect = useCallback(
    (e: MouseEvent, path: string) => {
      if (e.shiftKey && selectedPaths.length > 0) {
        const anchor = selectedPaths[0] ?? path;
        const ai = allVisiblePaths.indexOf(anchor);
        const bi = allVisiblePaths.indexOf(path);
        if (ai >= 0 && bi >= 0) {
          const [lo, hi] = ai < bi ? [ai, bi] : [bi, ai];
          setSelected(allVisiblePaths.slice(lo, hi + 1));
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        if (selectedPaths.includes(path)) {
          setSelected(selectedPaths.filter((p) => p !== path));
        } else {
          setSelected([...selectedPaths, path]);
        }
        return;
      }
      setSelected([path]);
    },
    [selectedPaths, setSelected, allVisiblePaths]
  );

  // ── Entry click (expand / open) ──────────────────────────────

  const handleEntryClick = useCallback(
    async (entry: FileTreeEntry) => {
      const isDir = entry.type === 'dir';
      if (isDir) {
        toggleExpanded(entry.path);
        if (!entry.children && !(useEditor.getState().loading[entry.path])) {
          setLoading(entry.path, true);
          try {
            const raw = await window.api.workspace.listFiles(entry.path, false);
            const children: FileTreeEntry[] = (raw as RawFileEntry[]).map(toFileTreeEntry);
            setChildren(entry.path, children);
          } catch {
            // silently swallow
          } finally {
            setLoading(entry.path, false);
          }
        }
      } else {
        try {
          const file = await window.api.editor.openFile(entry.path);
          openTab(file);
        } catch {
          // file not readable
        }
      }
    },
    [toggleExpanded, setLoading, setChildren, openTab]
  );

  // ── Context menu ─────────────────────────────────────────────

  const handleContextMenu = useCallback((e: MouseEvent, entry: FileTreeEntry) => {
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, target: entry });
    if (!selectedPaths.includes(entry.path)) {
      setSelected([entry.path]);
    }
  }, [selectedPaths, setSelected]);

  const handleContextAction = useCallback(
    async (action: ContextMenuAction['type']) => {
      const target = contextMenu?.target ?? null;
      if (!target) return;

      switch (action) {
        case 'open': {
          if (target.type !== 'dir') {
            try {
              const file = await window.api.editor.openFile(target.path);
              useEditor.getState().openTab(file);
            } catch { /* ignore */ }
          }
          break;
        }
        case 'rename': {
          setRenamingPath(target.path);
          break;
        }
        case 'cut': {
          const paths = selectedPaths.includes(target.path) ? selectedPaths : [target.path];
          setClipboard({ mode: 'cut', paths });
          break;
        }
        case 'copy': {
          const paths = selectedPaths.includes(target.path) ? selectedPaths : [target.path];
          setClipboard({ mode: 'copy', paths });
          break;
        }
        case 'paste': {
          const dir = target.type === 'dir' ? target.path : parentDir(target.path);
          await pasteAt(dir);
          await fetchRoot();
          break;
        }
        case 'delete': {
          const paths = selectedPaths.includes(target.path) ? selectedPaths : [target.path];
          await Promise.allSettled(paths.map((p) => window.api.workspace.fs.delete(p)));
          setSelected([]);
          await fetchRoot();
          break;
        }
        case 'copy-path': {
          const root = workspaceRoot ?? '';
          const abs = root ? `${root}/${target.path}`.replace(/\\/g, '/') : target.path;
          await navigator.clipboard.writeText(abs);
          break;
        }
        case 'copy-rel-path': {
          await navigator.clipboard.writeText(target.path);
          break;
        }
        case 'reveal': {
          await window.api.workspace.fs.revealInOS(target.path);
          break;
        }
        case 'terminal': {
          const dir = target.type === 'dir' ? target.path : parentDir(target.path);
          const root = workspaceRoot ?? '';
          const cwd = root ? `${root}/${dir}`.replace(/\\/g, '/') : dir;
          await window.api.terminal.create({ cwd });
          break;
        }
        case 'new-file': {
          setInlineCreate({ parentPath: target.path, kind: 'file' });
          if (!useEditor.getState().expanded[target.path]) {
            useEditor.getState().toggleExpanded(target.path);
          }
          break;
        }
        case 'new-folder': {
          setInlineCreate({ parentPath: target.path, kind: 'dir' });
          if (!useEditor.getState().expanded[target.path]) {
            useEditor.getState().toggleExpanded(target.path);
          }
          break;
        }
      }
    },
    [contextMenu, selectedPaths, setClipboard, pasteAt, fetchRoot, setSelected, workspaceRoot]
  );

  // ── Inline create confirm ─────────────────────────────────────

  const handleInlineConfirm = useCallback(
    async (name: string) => {
      if (!inlineCreate) return;
      const newPath = joinPath(inlineCreate.parentPath, name);
      try {
        if (inlineCreate.kind === 'file') {
          await window.api.workspace.fs.createFile(newPath);
        } else {
          await window.api.workspace.fs.createDirectory(newPath);
        }
      } catch { /* ignore */ }
      setInlineCreate(null);
      await fetchRoot();
    },
    [inlineCreate, fetchRoot]
  );

  // ── Rename confirm ────────────────────────────────────────────

  const handleRenameConfirm = useCallback(
    async (newName: string) => {
      if (!renamingPath) return;
      const dir = parentDir(renamingPath);
      const dst = dir === '.' ? newName : joinPath(dir, newName);
      try {
        await window.api.workspace.fs.rename(renamingPath, dst);
      } catch { /* ignore */ }
      setRenamingPath(null);
      setSelected([dst]);
      await fetchRoot();
    },
    [renamingPath, setSelected, fetchRoot]
  );

  // ── Drag-drop ─────────────────────────────────────────────────

  const handleDragStart = useCallback((e: DragEvent, path: string) => {
    e.dataTransfer.setData('text/plain', path);
    e.dataTransfer.effectAllowed = 'move';
    setDragSrc(path);
  }, []);

  const handleDragOver = useCallback((e: DragEvent, path: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget(path);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDropTarget(null);
  }, []);

  const handleDrop = useCallback(
    async (e: DragEvent, targetDir: string) => {
      e.preventDefault();
      setDropTarget(null);
      const src = e.dataTransfer.getData('text/plain') || dragSrc;
      if (!src || src === targetDir) return;
      const sep = src.includes('/') ? '/' : '\\';
      const name = src.split(sep).pop() ?? src;
      const dst = joinPath(targetDir, name);
      try {
        await window.api.workspace.fs.rename(src, dst);
      } catch { /* ignore */ }
      setDragSrc(null);
      await fetchRoot();
    },
    [dragSrc, fetchRoot]
  );

  // ── Keyboard shortcuts ────────────────────────────────────────

  const handleKeyDown = useCallback(
    async (e: KeyboardEvent<HTMLDivElement>) => {
      const firstSel = selectedPaths[0] ?? null;

      if (e.key === 'F2' && firstSel) {
        setRenamingPath(firstSel);
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' && firstSel) {
        await Promise.allSettled(selectedPaths.map((p) => window.api.workspace.fs.delete(p)));
        setSelected([]);
        await fetchRoot();
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        setSelected([]);
        setContextMenu(null);
        setInlineCreate(null);
        setRenamingPath(null);
        e.preventDefault();
        return;
      }
      const isCtrl = e.ctrlKey || e.metaKey;
      if (isCtrl && e.key === 'c' && firstSel) {
        setClipboard({ mode: 'copy', paths: selectedPaths });
        e.preventDefault();
        return;
      }
      if (isCtrl && e.key === 'x' && firstSel) {
        setClipboard({ mode: 'cut', paths: selectedPaths });
        e.preventDefault();
        return;
      }
      if (isCtrl && e.key === 'v' && clipboard && firstSel) {
        const dir = parentDir(firstSel);
        await pasteAt(dir);
        await fetchRoot();
        e.preventDefault();
        return;
      }
    },
    [selectedPaths, clipboard, setClipboard, pasteAt, fetchRoot, setSelected]
  );

  const loadingRoot = useEditor((s) => s.loading['.'] ?? false);
  const displayRoot = workspaceRoot
    ? workspaceRoot.replace(/\\/g, '/').split('/').pop() ?? workspaceRoot
    : null;

  const cutPaths = clipboard?.mode === 'cut' ? clipboard.paths : [];

  const totalHeight = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={paneRef}
      tabIndex={0}
      className="flex h-full flex-col overflow-hidden bg-bg-surface outline-none"
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => {
        if (e.target === paneRef.current || e.currentTarget === paneRef.current) {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, target: null });
        }
      }}
    >
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border-faint pl-3 pr-2">
        <span
          className="vlm-mono-caps min-w-0 flex-1 truncate text-[10px] tracking-[0.14em] text-text-tertiary"
          title={workspaceRoot ?? undefined}
        >
          {displayRoot ?? 'No workspace'}
        </span>
        <button
          type="button"
          onClick={toggleHiddenFiles}
          aria-label={showHidden ? 'Hide dotfiles' : 'Show dotfiles'}
          title={showHidden ? 'Hide dotfiles' : 'Show dotfiles'}
          className={cn(
            'grid h-[22px] w-[22px] place-items-center rounded transition-colors',
            showHidden
              ? 'text-text-secondary hover:bg-white/[0.06] hover:text-text-primary'
              : 'text-text-muted hover:bg-white/[0.06] hover:text-text-primary'
          )}
        >
          {showHidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
        </button>
        <button
          type="button"
          onClick={fetchRoot}
          aria-label="Refresh file tree"
          title="Refresh"
          className="grid h-[22px] w-[22px] place-items-center rounded text-text-muted transition-colors hover:bg-white/[0.06] hover:text-text-primary"
        >
          <RefreshCw className={cn('h-3 w-3', loadingRoot && 'animate-spin')} />
        </button>
      </div>

      {/* Tree body */}
      {!workspaceRoot ? (
        <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">Klasör aç</div>
      ) : treeRoot.length === 0 && !loadingRoot ? (
        <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">Boş</div>
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-y-auto py-1">
          {/* Outer spacer that makes the scrollbar reflect total virtual height */}
          <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
            {/* Inner strip translated to the first visible item's offset */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
              }}
            >
              {virtualItems.map((vItem) => {
                const row = flatRows[vItem.index];
                if (!row) return null;
                return (
                  <div key={vItem.key} data-index={vItem.index}>
                    <VirtualRow
                      row={row}
                      activeFilePath={activeTabId}
                      selectedPaths={selectedPaths}
                      cutPaths={cutPaths}
                      dropTarget={dropTarget}
                      renamingPath={renamingPath}
                      onContextMenu={handleContextMenu}
                      onSelect={handleSelect}
                      onDragStart={handleDragStart}
                      onDrop={handleDrop}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onInlineConfirm={handleInlineConfirm}
                      onInlineCancel={() => setInlineCreate(null)}
                      onRenameConfirm={handleRenameConfirm}
                      onRenameCancel={() => setRenamingPath(null)}
                      onEntryClick={handleEntryClick}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Context menu portal */}
      {contextMenu && (
        <TreeContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          target={contextMenu.target}
          clipboard={clipboard}
          onClose={() => setContextMenu(null)}
          onAction={handleContextAction}
        />
      )}
    </div>
  );
}
