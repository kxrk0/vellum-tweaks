import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactElement,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { cn } from '@/lib/cn';
import type { DependencyGraph, GraphNode } from '@shared/types';

// ── Radial layout ─────────────────────────────────────────────────────────────

interface LayoutNode extends GraphNode {
  x: number;
  y: number;
  r: number; // visual radius
}

const MIN_R = 4;
const MAX_R = 18;

function logScale(size: number, min: number, max: number): number {
  if (size <= 0) return MIN_R;
  const logMin = Math.log1p(min);
  const logMax = Math.log1p(max);
  const logVal = Math.log1p(size);
  if (logMax === logMin) return (MIN_R + MAX_R) / 2;
  return MIN_R + ((logVal - logMin) / (logMax - logMin)) * (MAX_R - MIN_R);
}

function computeLayout(graph: DependencyGraph, filter: string): LayoutNode[] {
  const pattern = filter.trim().toLowerCase();
  const activeNodes = pattern
    ? graph.nodes.filter((n) => n.id.toLowerCase().includes(pattern))
    : graph.nodes;

  if (activeNodes.length === 0) return [];

  // Rank by in-degree (most-imported = centre)
  const inDegree = new Map<string, number>();
  for (const n of activeNodes) inDegree.set(n.id, 0);
  for (const e of graph.edges) {
    if (inDegree.has(e.from) && inDegree.has(e.to)) {
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }
  const sorted = [...activeNodes].sort(
    (a, b) => (inDegree.get(b.id) ?? 0) - (inDegree.get(a.id) ?? 0)
  );

  const maxSize = Math.max(...activeNodes.map((n) => n.size), 1);
  const minSize = Math.min(...activeNodes.map((n) => n.size), 0);

  const cx = 0;
  const cy = 0;

  if (sorted.length === 1) {
    const n = sorted[0]!;
    return [{ ...n, x: cx, y: cy, r: logScale(n.size, minSize, maxSize) }];
  }

  const result: LayoutNode[] = [];

  // Centre: most-imported file
  const centre = sorted[0]!;
  result.push({ ...centre, x: cx, y: cy, r: logScale(centre.size, minSize, maxSize) });

  // Assign remaining nodes to rings
  const rest = sorted.slice(1);
  const RING_COUNTS = [8, 16, 24, 32, 48];
  const RING_RADII = [90, 160, 230, 300, 370];

  let offset = 0;
  for (let ring = 0; ring < RING_COUNTS.length && offset < rest.length; ring++) {
    const count = Math.min(RING_COUNTS[ring]!, rest.length - offset);
    const radius = RING_RADII[ring]!;
    for (let i = 0; i < count; i++) {
      const node = rest[offset + i]!;
      const angle = (2 * Math.PI * i) / count;
      result.push({
        ...node,
        x: cx + radius * Math.cos(angle),
        y: cy + radius * Math.sin(angle),
        r: logScale(node.size, minSize, maxSize)
      });
    }
    offset += count;
  }

  // Overflow: last ring with all remaining
  if (offset < rest.length) {
    const remaining = rest.slice(offset);
    const radius = RING_RADII[RING_RADII.length - 1]! + 70;
    for (let i = 0; i < remaining.length; i++) {
      const node = remaining[i]!;
      const angle = (2 * Math.PI * i) / remaining.length;
      result.push({
        ...node,
        x: cx + radius * Math.cos(angle),
        y: cy + radius * Math.sin(angle),
        r: logScale(node.size, minSize, maxSize)
      });
    }
  }

  return result;
}

// ── Edge opacity ──────────────────────────────────────────────────────────────

/** Count raw edges between a pair (for visual weight). */
function edgeWeight(
  from: string,
  to: string,
  graph: DependencyGraph
): number {
  return graph.edges.filter((e) => e.from === from && e.to === to).length;
}

// ── Component ─────────────────────────────────────────────────────────────────

interface SidePanel {
  nodeId: string;
  dependents: string[];
  dependencies: string[];
}

export function CodebaseMap(): ReactElement {
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [sidePanel, setSidePanel] = useState<SidePanel | null>(null);

  // SVG viewport transform
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [scale, setScale] = useState(1);
  const panRef = useRef<{ startX: number; startY: number; tx: number; ty: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Load graph on mount + subscribe to updates
  useEffect(() => {
    setLoading(true);
    window.api.graph.get().then((g) => {
      setGraph(g);
      setLoading(false);
    }).catch(() => setLoading(false));

    // Force build if not available
    window.api.graph.get().then((g) => {
      if (!g) void window.api.graph.build();
    }).catch(() => undefined);

    const unsub = window.api.graph.onUpdated((g) => {
      setGraph(g);
      setLoading(false);
    });

    return () => { unsub?.(); };
  }, []);

  const nodes = graph ? computeLayout(graph, filter) : [];

  // Build highlight sets
  const highlightDeps = new Set<string>();
  const highlightDependents = new Set<string>();
  if (selected && graph) {
    // direct dependents (files that import selected)
    for (const e of graph.edges) {
      if (e.to === selected) highlightDependents.add(e.from);
      if (e.from === selected) highlightDeps.add(e.to);
    }
  }

  const handleNodeClick = useCallback((nodeId: string) => {
    if (!graph) return;
    if (selected === nodeId) {
      setSelected(null);
      setSidePanel(null);
      return;
    }
    setSelected(nodeId);
    const dependents = graph.edges.filter((e) => e.to === nodeId).map((e) => e.from);
    const dependencies = graph.edges.filter((e) => e.from === nodeId).map((e) => e.to);
    setSidePanel({ nodeId, dependents, dependencies });
  }, [graph, selected]);

  // Pan handlers
  const handlePointerDown = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    // Only pan on empty space (the SVG background)
    if ((e.target as Element).tagName !== 'svg' && (e.target as Element).tagName !== 'rect') return;
    panRef.current = { startX: e.clientX, startY: e.clientY, tx: translate.x, ty: translate.y };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }, [translate]);

  const handlePointerMove = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (!panRef.current) return;
    setTranslate({
      x: panRef.current.tx + (e.clientX - panRef.current.startX),
      y: panRef.current.ty + (e.clientY - panRef.current.startY)
    });
  }, []);

  const handlePointerUp = useCallback(() => { panRef.current = null; }, []);

  const handleWheel = useCallback((e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setScale((s) => Math.max(0.15, Math.min(4, s * delta)));
  }, []);

  const basename = (p: string): string => p.split('/').pop() ?? p;

  // Build node map for edge lookup
  const nodeMap = new Map<string, LayoutNode>(nodes.map((n) => [n.id, n]));

  return (
    <div className="vlm-codemap-pane flex h-full flex-col overflow-hidden bg-bg-surface">
      {/* Pane toolbar */}
      <div className="flex h-9 shrink-0 items-center border-b border-border-faint px-3">
        <span className="flex-1" />
        {/* Rebuild button */}
        <button
          type="button"
          onClick={() => { setLoading(true); void window.api.graph.build(); }}
          aria-label="Rebuild dependency graph"
          title="Rebuild"
          className="mb-1.5 grid h-5 w-5 place-items-center rounded text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
        >
          <svg viewBox="0 0 14 14" className={cn('h-3 w-3', loading && 'animate-spin')} fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 7A5 5 0 1 0 7 2" strokeLinecap="round"/>
            <path d="M7 2 5 4l2 2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
      </div>

      {/* Search */}
      <div className="border-b border-border-faint px-2 py-1.5">
        <input
          type="text"
          placeholder="Filter files…"
          value={filter}
          onChange={(e) => { setFilter(e.target.value); setSelected(null); setSidePanel(null); }}
          className="w-full rounded bg-bg-elevated px-2 py-1 text-[11.5px] text-text-secondary placeholder:text-text-muted outline-none focus:ring-1 focus:ring-border-strong"
        />
      </div>

      {/* SVG canvas */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-[11px] text-text-muted tracking-widest uppercase">Building graph…</span>
          </div>
        )}
        {!loading && nodes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center px-4 text-center">
            <span className="text-[11px] text-text-muted">No files found. Open a workspace folder.</span>
          </div>
        )}
        {!loading && nodes.length > 0 && (
          <svg
            ref={svgRef}
            className="vlm-codemap-svg h-full w-full cursor-grab active:cursor-grabbing select-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
          >
            {/* Hit area for panning */}
            <rect x="-50%" y="-50%" width="200%" height="200%" fill="transparent" />

            <g transform={`translate(${(svgRef.current?.clientWidth ?? 300) / 2 + translate.x} ${(svgRef.current?.clientHeight ?? 400) / 2 + translate.y}) scale(${scale})`}>
              {/* Edges */}
              {graph && nodes.length > 0 && graph.edges
                .filter((e) => nodeMap.has(e.from) && nodeMap.has(e.to))
                .map((e, i) => {
                  const fromNode = nodeMap.get(e.from)!;
                  const toNode = nodeMap.get(e.to)!;
                  const isHighlighted =
                    (selected === e.from && highlightDeps.has(e.to)) ||
                    (selected === e.to && highlightDependents.has(e.from));
                  const w = edgeWeight(e.from, e.to, graph);
                  const baseOpacity = Math.min(0.08 + w * 0.03, 0.35);
                  return (
                    <line
                      key={i}
                      className="vlm-codemap-edge"
                      x1={fromNode.x}
                      y1={fromNode.y}
                      x2={toNode.x}
                      y2={toNode.y}
                      stroke={isHighlighted
                        ? (selected === e.to ? 'var(--success)' : 'var(--text-tertiary)')
                        : 'var(--border-default)'}
                      strokeWidth={isHighlighted ? 1.5 : 0.8}
                      strokeOpacity={isHighlighted ? 0.9 : baseOpacity}
                    />
                  );
                })
              }

              {/* Nodes */}
              {nodes.map((n) => {
                const isSelected = selected === n.id;
                const isDep = highlightDeps.has(n.id);
                const isDependent = highlightDependents.has(n.id);
                const dim = selected !== null && !isSelected && !isDep && !isDependent;
                const label = basename(n.id);

                return (
                  <g
                    key={n.id}
                    className="vlm-codemap-node"
                    transform={`translate(${n.x}, ${n.y})`}
                    onClick={() => handleNodeClick(n.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <circle
                      r={n.r}
                      fill={isSelected
                        ? 'var(--text-secondary)'
                        : isDep
                          ? 'var(--text-tertiary)'
                          : isDependent
                            ? 'var(--success)'
                            : 'var(--bg-overlay)'}
                      stroke={isSelected || isDep || isDependent
                        ? (isDependent ? 'var(--success)' : 'var(--border-strong)')
                        : 'var(--border-default)'}
                      strokeWidth={isSelected ? 1.5 : 0.8}
                      opacity={dim ? 0.2 : 1}
                    />
                    {/* Label — only show when scale is high enough */}
                    {scale > 0.55 && (
                      <text
                        dy={n.r + 9}
                        textAnchor="middle"
                        fontSize={8}
                        fill="var(--text-tertiary)"
                        opacity={dim ? 0.15 : isSelected ? 1 : isDependent || isDep ? 0.9 : 0.55}
                        fontFamily="var(--font-mono, monospace)"
                        style={{ pointerEvents: 'none' }}
                      >
                        {label.length > 22 ? label.slice(0, 19) + '…' : label}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* Side panel */}
        {sidePanel && (
          <div className="absolute right-0 bottom-0 top-0 w-48 overflow-y-auto border-l border-border-faint bg-bg-surface p-2 text-[10.5px] text-text-secondary">
            <button
              type="button"
              className="mb-1.5 w-full truncate text-left font-medium text-text-primary text-[11px]"
              onClick={() => { setSelected(null); setSidePanel(null); }}
              title="Dismiss"
            >
              ✕ {basename(sidePanel.nodeId)}
            </button>
            <div className="mb-0.5 text-text-muted uppercase tracking-widest" style={{ fontSize: 9 }}>Dependents ({sidePanel.dependents.length})</div>
            {sidePanel.dependents.length === 0 && (
              <div className="mb-2 text-text-muted italic">none</div>
            )}
            {sidePanel.dependents.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleNodeClick(d)}
                className="mb-0.5 block w-full truncate text-left text-[10px] text-success hover:text-text-primary transition-colors"
                title={d}
              >
                {basename(d)}
              </button>
            ))}
            <div className="mb-0.5 mt-2 text-text-muted uppercase tracking-widest" style={{ fontSize: 9 }}>Dependencies ({sidePanel.dependencies.length})</div>
            {sidePanel.dependencies.length === 0 && (
              <div className="text-text-muted italic">none</div>
            )}
            {sidePanel.dependencies.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleNodeClick(d)}
                className="mb-0.5 block w-full truncate text-left text-[10px] text-text-tertiary hover:text-text-primary transition-colors"
                title={d}
              >
                {basename(d)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Footer stats */}
      {graph && !loading && (
        <div className="flex shrink-0 items-center gap-3 border-t border-border-faint px-3 py-1">
          <span className="text-[9.5px] text-text-muted font-mono">
            {graph.nodes.length} files · {graph.edges.length} imports
          </span>
          {selected && (
            <span className="text-[9.5px] text-text-tertiary truncate font-mono max-w-[120px]" title={selected}>
              {basename(selected)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
