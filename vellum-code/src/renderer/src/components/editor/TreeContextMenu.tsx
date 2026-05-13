import { useEffect, useRef, type ReactElement } from 'react';
import {
  FileText,
  FolderPlus,
  Pencil,
  Scissors,
  Copy,
  Clipboard,
  Trash2,
  Link,
  FolderOpen,
  Terminal,
  ChevronRight
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { FileTreeEntry } from '@shared/types';
import type { TreeClipboard } from '@/stores/editor';

export interface ContextMenuAction {
  type:
    | 'open'
    | 'rename'
    | 'cut'
    | 'copy'
    | 'paste'
    | 'delete'
    | 'copy-path'
    | 'copy-rel-path'
    | 'reveal'
    | 'terminal'
    | 'new-file'
    | 'new-folder';
}

interface Props {
  x: number;
  y: number;
  target: FileTreeEntry | null;
  clipboard: TreeClipboard | null;
  onClose: () => void;
  onAction: (action: ContextMenuAction['type']) => void;
}

interface MenuRow {
  id: ContextMenuAction['type'];
  label: string;
  shortcut?: string;
  icon: ReactElement;
  disabled?: boolean;
  danger?: boolean;
}

export function TreeContextMenu({ x, y, target, clipboard, onClose, onAction }: Props): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);
  const isDir = target?.type === 'dir';

  // Clamp position to viewport on mount.
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.right > vw) el.style.left = `${vw - rect.width - 8}px`;
    if (rect.bottom > vh) el.style.top = `${vh - rect.height - 8}px`;
  }, []);

  // Close on click-outside or Escape.
  useEffect(() => {
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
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

  const fileRows: MenuRow[] = [
    { id: 'open', label: 'Open', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'rename', label: 'Rename', shortcut: 'F2', icon: <Pencil className="h-3.5 w-3.5" /> },
    { id: 'cut', label: 'Cut', shortcut: 'Ctrl+X', icon: <Scissors className="h-3.5 w-3.5" /> },
    { id: 'copy', label: 'Copy', shortcut: 'Ctrl+C', icon: <Copy className="h-3.5 w-3.5" /> },
    {
      id: 'paste',
      label: 'Paste',
      shortcut: 'Ctrl+V',
      icon: <Clipboard className="h-3.5 w-3.5" />,
      disabled: !clipboard
    },
    { id: 'delete', label: 'Delete', shortcut: 'Del', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true }
  ];

  const dirRows: MenuRow[] = [
    { id: 'new-file', label: 'New File…', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'new-folder', label: 'New Folder…', icon: <FolderPlus className="h-3.5 w-3.5" /> },
    { id: 'rename', label: 'Rename', shortcut: 'F2', icon: <Pencil className="h-3.5 w-3.5" /> },
    {
      id: 'paste',
      label: 'Paste',
      shortcut: 'Ctrl+V',
      icon: <Clipboard className="h-3.5 w-3.5" />,
      disabled: !clipboard
    },
    { id: 'delete', label: 'Delete', shortcut: 'Del', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true }
  ];

  const topRows = isDir ? dirRows : fileRows;

  const bottomRows: MenuRow[] = [
    { id: 'copy-path', label: 'Copy Path', icon: <Link className="h-3.5 w-3.5" /> },
    { id: 'copy-rel-path', label: 'Copy Relative Path', icon: <ChevronRight className="h-3.5 w-3.5" /> },
    { id: 'reveal', label: 'Reveal in Explorer', icon: <FolderOpen className="h-3.5 w-3.5" /> },
    { id: 'terminal', label: 'Open in Terminal', icon: <Terminal className="h-3.5 w-3.5" /> }
  ];

  const handleAction = (id: ContextMenuAction['type'], disabled?: boolean): void => {
    if (disabled) return;
    onAction(id);
    onClose();
  };

  return (
    <div
      ref={menuRef}
      className="vlm-tree-context-menu"
      style={{ left: x, top: y }}
      role="menu"
      aria-label="File tree context menu"
    >
      {topRows.map((row) => (
        <button
          key={row.id}
          type="button"
          role="menuitem"
          disabled={row.disabled}
          onClick={() => handleAction(row.id, row.disabled)}
          className={cn('vlm-tree-context-row', row.danger && 'is-danger', row.disabled && 'is-disabled')}
        >
          <span className="vlm-ctx-icon">{row.icon}</span>
          <span className="vlm-ctx-label">{row.label}</span>
          {row.shortcut && <span className="vlm-ctx-shortcut">{row.shortcut}</span>}
        </button>
      ))}

      <div className="vlm-tree-context-divider" role="separator" />

      {bottomRows.map((row) => (
        <button
          key={row.id}
          type="button"
          role="menuitem"
          onClick={() => handleAction(row.id)}
          className="vlm-tree-context-row"
        >
          <span className="vlm-ctx-icon">{row.icon}</span>
          <span className="vlm-ctx-label">{row.label}</span>
        </button>
      ))}
    </div>
  );
}
