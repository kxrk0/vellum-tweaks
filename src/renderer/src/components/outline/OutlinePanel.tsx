import { useState, useEffect, type ReactElement } from 'react';
import { cn } from '@/lib/cn';
import { useEditor, selectActivePaneTabs, selectActiveTabId } from '@/stores/editor';
import type { LspNavTreeNode } from '@shared/types';

// ── Kind icons ────────────────────────────────────────────────────────────────
// Compact text glyphs instead of importing icon packs — keeps bundle small.

const KIND_GLYPH: Record<string, string> = {
  class:          'C',
  interface:      'I',
  enum:           'E',
  'enum member':  'E',
  function:       'f',
  method:         'm',
  constructor:    'c',
  property:       'p',
  'get accessor': 'p',
  'set accessor': 'p',
  variable:       'v',
  'const':        'v',
  let:            'v',
  type:           'T',
  alias:          'T',
  module:         'M',
  namespace:      'N',
};

const KIND_COLOR: Record<string, string> = {
  class:     '#c4a0e8',
  interface: '#7ec8e3',
  enum:      '#f0c060',
  function:  '#82c99e',
  method:    '#82c99e',
  property:  '#e4e4e4',
  variable:  '#aaaaaa',
  type:      '#7ec8e3',
  module:    '#d4a0a0',
};

function kindGlyph(kind: string): string {
  return KIND_GLYPH[kind.toLowerCase()] ?? '·';
}

function kindColor(kind: string): string {
  return KIND_COLOR[kind.toLowerCase()] ?? 'var(--text-muted)';
}

// ── Flatten tree for rendering ────────────────────────────────────────────────

interface FlatRow {
  node: LspNavTreeNode;
  depth: number;
}

function flatten(
  nodes: LspNavTreeNode[] | undefined,
  depth: number,
  out: FlatRow[]
): void {
  if (!nodes) return;
  for (const node of nodes) {
    // Skip the invisible root "file" node tsserver places at depth 0.
    if (depth === 0 && node.kind === 'script') {
      flatten(node.children, 0, out);
      continue;
    }
    out.push({ node, depth });
    flatten(node.children, depth + 1, out);
  }
}

// ── OutlineRow ────────────────────────────────────────────────────────────────

interface OutlineRowProps {
  row: FlatRow;
  isActive: boolean;
  onClick: (node: LspNavTreeNode) => void;
}

function OutlineRow({ row, isActive, onClick }: OutlineRowProps): ReactElement {
  const { node, depth } = row;
  const glyph = kindGlyph(node.kind);
  const color = kindColor(node.kind);

  return (
    <button
      type="button"
      onClick={() => onClick(node)}
      className={cn('vlm-outline-row', isActive && 'is-active')}
      style={{ paddingLeft: 8 + depth * 14 }}
      title={`${node.kind}: ${node.text} — line ${node.startLine}`}
    >
      <span
        className="vlm-outline-kind-icon"
        style={{ color }}
        aria-hidden
      >
        {glyph}
      </span>
      <span className="min-w-0 flex-1 truncate">{node.text}</span>
      <span className="shrink-0 tabular-nums text-[10px] text-text-muted">
        {node.startLine}
      </span>
    </button>
  );
}

// ── OutlinePanel ──────────────────────────────────────────────────────────────

export function OutlinePanel(): ReactElement {
  const activeTabId    = useEditor(selectActiveTabId);
  const tabs           = useEditor(selectActivePaneTabs);

  const activeTab = tabs.find((t: { id: string }) => t.id === activeTabId) ?? null;
  const filePath  = activeTab?.path ?? null;

  const [tree, setTree] = useState<LspNavTreeNode | null>(null);
  const [activeLine, setActiveLine] = useState(1);
  const [lspUnavailable, setLspUnavailable] = useState(false);

  // Fetch navtree when active file changes.
  useEffect(() => {
    if (!filePath) { setTree(null); return; }
    setLspUnavailable(false);
    void (async () => {
      try {
        const result = await window.api.lsp.navTree(filePath);
        setTree(result);
        if (!result) setLspUnavailable(true);
      } catch {
        setTree(null);
        setLspUnavailable(true);
      }
    })();
  }, [filePath]);

  // Re-fetch when the active tab content changes (saves trigger refresh).
  useEffect(() => {
    if (!filePath) return;
    const tab = tabs.find((t: { path: string }) => t.path === filePath);
    if (!tab) return;
    // Reset so the next render re-fetches.
    setTree(null);
    setLspUnavailable(false);
    void (async () => {
      try {
        const result = await window.api.lsp.navTree(filePath);
        setTree(result);
        if (!result) setLspUnavailable(true);
      } catch {
        setTree(null);
        setLspUnavailable(true);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.content]);

  const rows: FlatRow[] = [];
  flatten(tree ? [tree] : undefined, 0, rows);

  const handleRowClick = (node: LspNavTreeNode): void => {
    setActiveLine(node.startLine);
    // Broadcast a jump event that EditorPane listens to.
    window.dispatchEvent(
      new CustomEvent('vlm:outline-jump', { detail: { line: node.startLine } })
    );
  };

  return (
    <div className="vlm-outline-panel flex h-full flex-col overflow-hidden bg-bg-surface">
      {/* Pane toolbar */}
      {rows.length > 0 && (
        <div className="flex h-8 shrink-0 items-center border-b border-border-faint px-3">
          <span className="flex-1" />
          <span className="vlm-mono-caps text-text-muted">{rows.length}</span>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto py-1">
        {!filePath ? (
          <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">
            No file open
          </div>
        ) : lspUnavailable ? (
          <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">
            LSP unavailable
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 py-6 text-center text-[11.5px] text-text-muted">
            No symbols
          </div>
        ) : (
          rows.map((row, i) => (
            <OutlineRow
              key={`${row.node.text}-${row.node.startLine}-${i}`}
              row={row}
              isActive={activeLine === row.node.startLine}
              onClick={handleRowClick}
            />
          ))
        )}
      </div>
    </div>
  );
}
