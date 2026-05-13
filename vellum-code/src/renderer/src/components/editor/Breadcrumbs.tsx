import { useState, useEffect, useRef, useCallback, type ReactElement } from 'react';
import type * as Monaco from 'monaco-editor';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { LspNavTreeNode } from '@shared/types';

// Render the breadcrumb only when it adds something the editor tab doesn't —
// either a directory path or a symbol position under the cursor. A bare
// "filename >" chevron in workspace-root / non-LSP files (HTML, plain text)
// duplicates the tab title and looks broken.

// ── Helpers ──────────────────────────────────────────────────────────────────

function splitPath(filePath: string): string[] {
  return filePath.replace(/\\/g, '/').split('/').filter(Boolean);
}

function basename(filePath: string): string {
  const parts = splitPath(filePath);
  return parts[parts.length - 1] ?? filePath;
}

function dirname(filePath: string): string[] {
  const parts = splitPath(filePath);
  return parts.slice(0, -1);
}

/** Walk navtree to find the deepest enclosing symbol path for a 1-based line number. */
function findSymbolPath(
  nodes: LspNavTreeNode[] | undefined,
  line: number
): LspNavTreeNode[] {
  if (!nodes) return [];
  for (const node of nodes) {
    if (line >= node.startLine && line <= node.endLine) {
      // Try to go deeper.
      const child = findSymbolPath(node.children, line);
      return [node, ...child];
    }
  }
  return [];
}

/** Siblings at the same nesting level — children of the parent node. */
function siblingSymbols(
  nodes: LspNavTreeNode[] | undefined,
  targetText: string
): LspNavTreeNode[] {
  if (!nodes) return [];
  return nodes.filter((n) => n.text !== targetText);
}

// ── Popover ──────────────────────────────────────────────────────────────────

interface PopoverProps {
  items: string[];
  onSelect: (item: string) => void;
  onClose: () => void;
}

function Popover({ items, onSelect, onClose }: PopoverProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="vlm-breadcrumb-popover"
      role="listbox"
    >
      {items.length === 0 ? (
        <div className="px-3 py-1.5 text-text-muted text-[11px]">No siblings</div>
      ) : (
        items.map((item) => (
          <button
            key={item}
            type="button"
            role="option"
            aria-selected={false}
            className="vlm-breadcrumb-popover-item"
            onClick={() => { onSelect(item); onClose(); }}
          >
            {item}
          </button>
        ))
      )}
    </div>
  );
}

// ── Segment ───────────────────────────────────────────────────────────────────

interface SegmentProps {
  label: string;
  isActive: boolean;
  siblings: string[];
  onSegmentClick: () => void;
  onSiblingSelect: (sibling: string) => void;
}

function Segment({
  label,
  isActive,
  siblings,
  onSegmentClick,
  onSiblingSelect
}: SegmentProps): ReactElement {
  const [popoverOpen, setPopoverOpen] = useState(false);

  return (
    <span className="relative flex items-center">
      <button
        type="button"
        onClick={onSegmentClick}
        className={cn('vlm-breadcrumb-segment', isActive && 'is-active')}
      >
        {label}
      </button>
      <button
        type="button"
        aria-label="Show siblings"
        onClick={() => setPopoverOpen((p) => !p)}
        className="vlm-breadcrumb-chevron"
      >
        <ChevronRight className="h-2.5 w-2.5" />
      </button>
      {popoverOpen && (
        <Popover
          items={siblings}
          onSelect={onSiblingSelect}
          onClose={() => setPopoverOpen(false)}
        />
      )}
    </span>
  );
}

// ── Breadcrumbs ───────────────────────────────────────────────────────────────

export interface BreadcrumbsProps {
  filePath: string;
  editor: Monaco.editor.IStandaloneCodeEditor | null;
}

export function Breadcrumbs({ filePath, editor }: BreadcrumbsProps): ReactElement {
  const [cursorLine, setCursorLine] = useState(1);
  const [navTree, setNavTree] = useState<LspNavTreeNode | null>(null);
  // Cache navtree per path so we don't hammer IPC on every cursor move.
  const treeCache = useRef<Map<string, LspNavTreeNode | null>>(new Map());

  // Subscribe to Monaco cursor position changes.
  useEffect(() => {
    if (!editor) return;
    const disposable = editor.onDidChangeCursorPosition((e) => {
      setCursorLine(e.position.lineNumber);
    });
    return () => disposable.dispose();
  }, [editor]);

  // Fetch navtree when filePath changes.
  useEffect(() => {
    if (!filePath) { setNavTree(null); return; }
    const cached = treeCache.current.get(filePath);
    if (cached !== undefined) { setNavTree(cached); return; }

    void (async () => {
      try {
        const tree = await window.api.lsp.navTree(filePath);
        treeCache.current.set(filePath, tree);
        setNavTree(tree);
      } catch {
        treeCache.current.set(filePath, null);
        setNavTree(null);
      }
    })();
  }, [filePath]);

  // Invalidate cache on file save (content change) — re-fetch.
  useEffect(() => {
    if (!editor || !filePath) return;
    const disposable = editor.onDidChangeModelContent(() => {
      treeCache.current.delete(filePath);
    });
    return () => disposable.dispose();
  }, [editor, filePath]);

  const dirParts = dirname(filePath);
  const filename = basename(filePath);
  const symbolPath = findSymbolPath(navTree?.children, cursorLine);

  const jumpToLine = useCallback(
    (line: number) => {
      if (!editor) return;
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.focus();
    },
    [editor]
  );

  // Hide the bar when there's nothing useful beyond the bare filename — render
  // an empty placeholder div instead of returning early. Keeps the hook call
  // graph stable across renders (React strict-mode + HMR was tripping on early
  // returns inside this component).
  const isEmpty = dirParts.length === 0 && symbolPath.length === 0;

  return (
    <div
      className="vlm-breadcrumbs"
      aria-label="Breadcrumbs"
      data-empty={isEmpty || undefined}
      style={isEmpty ? { display: 'none' } : undefined}
    >
      {/* Directory segments — no-op click for now */}
      {dirParts.map((part, i) => (
        <span key={i} className="flex items-center">
          <Segment
            label={part}
            isActive={false}
            siblings={[]}
            onSegmentClick={() => undefined}
            onSiblingSelect={() => undefined}
          />
        </span>
      ))}

      {/* Filename segment */}
      <Segment
        label={filename}
        isActive={symbolPath.length === 0}
        siblings={[]}
        onSegmentClick={() => jumpToLine(1)}
        onSiblingSelect={() => undefined}
      />

      {/* Symbol breadcrumb segments */}
      {symbolPath.map((sym, i) => {
        const parentChildren =
          i === 0
            ? navTree?.children
            : symbolPath[i - 1]?.children;
        const siblings = siblingSymbols(parentChildren, sym.text).map((s) => s.text);
        const isLast = i === symbolPath.length - 1;
        return (
          <Segment
            key={`${sym.text}-${i}`}
            label={sym.text}
            isActive={isLast}
            siblings={siblings}
            onSegmentClick={() => jumpToLine(sym.startLine)}
            onSiblingSelect={(text) => {
              const target = (parentChildren ?? []).find((s) => s.text === text);
              if (target) jumpToLine(target.startLine);
            }}
          />
        );
      })}
    </div>
  );
}
