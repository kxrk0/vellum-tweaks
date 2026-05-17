import { useMemo, useState, type ReactElement } from 'react';

/**
 * Minimal SVG line chart for spend / audit / token-usage series.
 *
 * Vellum design: monokrom — single white line on the charcoal surface,
 * faint axis grid, Geist Mono labels, dotted "today" marker. No tooltip
 * libraries — the SVG is the entire surface and hover hits a thin
 * vertical guide that snaps to the nearest data point.
 *
 * The series is plotted as a polyline; we deliberately do NOT stack
 * input/output as separate fills — the brief is to keep it monokrom.
 * If a caller passes two series (input vs output), the second renders
 * as a dimmed companion line.
 */

export interface SeriesPoint {
  /** ISO date "YYYY-MM-DD". Used as the x-axis label. */
  date: string;
  value: number;
}

export interface SpendLineChartProps {
  primary: SeriesPoint[];
  /** Optional secondary series rendered as a dim line below. */
  secondary?: SeriesPoint[];
  /** Optional label shown when the user hovers a point. */
  formatValue?: (n: number) => string;
  /** Height in px (width fills its container). */
  height?: number;
  /** ARIA label on the chart container. */
  ariaLabel?: string;
}

const PAD_LEFT = 36;
const PAD_RIGHT = 8;
const PAD_TOP = 8;
const PAD_BOTTOM = 22;

function defaultFormat(n: number): string {
  return n.toLocaleString();
}

export function SpendLineChart({
  primary,
  secondary,
  formatValue = defaultFormat,
  height = 160,
  ariaLabel = 'Spend over time',
}: SpendLineChartProps): ReactElement {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // The chart is responsive horizontally — we use a viewBox so the
  // path coordinates scale cleanly. Pick a virtual width that maps
  // 1:1 with how many days we're plotting (1 unit per day = crisp).
  const W = Math.max(240, primary.length * 16);
  const H = height;

  const { points, secondaryPoints, maxY, niceMaxY, scaleX, scaleY } = useMemo(() => {
    const max = Math.max(
      1,
      ...primary.map((p) => p.value),
      ...(secondary?.map((p) => p.value) ?? [])
    );
    // Round max up to a nice number so the y-axis label reads cleanly.
    const niceMax = niceCeiling(max);
    const innerW = W - PAD_LEFT - PAD_RIGHT;
    const innerH = H - PAD_TOP - PAD_BOTTOM;
    const sx = (i: number): number =>
      primary.length === 1
        ? PAD_LEFT + innerW / 2
        : PAD_LEFT + (i / (primary.length - 1)) * innerW;
    const sy = (v: number): number => PAD_TOP + innerH - (v / niceMax) * innerH;
    return {
      points: primary.map((p, i) => ({ x: sx(i), y: sy(p.value), value: p.value, date: p.date })),
      secondaryPoints: secondary
        ? secondary.map((p, i) => ({ x: sx(i), y: sy(p.value), value: p.value, date: p.date }))
        : null,
      maxY: max,
      niceMaxY: niceMax,
      scaleX: sx,
      scaleY: sy,
    };
  }, [primary, secondary, W, H]);

  if (primary.length === 0) {
    return (
      <div
        className="flex items-center justify-center font-mono text-[11px] text-text-muted"
        style={{ height }}
      >
        No data yet.
      </div>
    );
  }

  const pathD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');
  const secondaryPathD = secondaryPoints
    ? secondaryPoints
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ')
    : null;

  const hovered = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length
    ? points[hoverIdx]!
    : null;

  // Hand-pick three Y ticks so the axis stays legible without clutter.
  const yTicks = [niceMaxY, niceMaxY / 2, 0];

  function onMove(e: React.MouseEvent<SVGSVGElement>): void {
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const localX = ((e.clientX - rect.left) / rect.width) * W;
    let bestI = 0;
    let bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = Math.abs(points[i]!.x - localX);
      if (d < bestDist) {
        bestDist = d;
        bestI = i;
      }
    }
    setHoverIdx(bestI);
  }

  return (
    <div className="vlm-spend-chart relative w-full" style={{ height }} aria-label={ariaLabel} role="img">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        width="100%"
        height={height}
        onMouseMove={onMove}
        onMouseLeave={() => setHoverIdx(null)}
        style={{ display: 'block' }}
      >
        {/* Y grid */}
        {yTicks.map((t, i) => (
          <line
            key={`y-${i}`}
            x1={PAD_LEFT}
            x2={W - PAD_RIGHT}
            y1={scaleY(t)}
            y2={scaleY(t)}
            stroke="var(--border-faint)"
            strokeWidth={1}
            shapeRendering="crispEdges"
          />
        ))}
        {/* Y labels */}
        {yTicks.map((t, i) => (
          <text
            key={`yl-${i}`}
            x={PAD_LEFT - 6}
            y={scaleY(t)}
            dy="0.32em"
            textAnchor="end"
            fontFamily="Geist Mono, ui-monospace, monospace"
            fontSize="10"
            fill="var(--text-muted)"
          >
            {formatValue(t)}
          </text>
        ))}

        {/* Secondary line — dimmed companion (e.g. input vs output) */}
        {secondaryPathD && (
          <path
            d={secondaryPathD}
            fill="none"
            stroke="var(--text-tertiary)"
            strokeWidth={1}
            strokeDasharray="2 2"
            opacity={0.55}
          />
        )}

        {/* Primary line */}
        <path
          d={pathD}
          fill="none"
          stroke="var(--text-primary)"
          strokeWidth={1.4}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Today marker — vertical dotted line at the last point */}
        <line
          x1={points[points.length - 1]!.x}
          x2={points[points.length - 1]!.x}
          y1={PAD_TOP}
          y2={H - PAD_BOTTOM}
          stroke="var(--text-muted)"
          strokeWidth={1}
          strokeDasharray="1 3"
          opacity={0.55}
        />

        {/* X axis labels — first / middle / last */}
        {[0, Math.floor((points.length - 1) / 2), points.length - 1]
          .filter((v, i, a) => a.indexOf(v) === i)
          .map((i) => {
            const p = points[i]!;
            return (
              <text
                key={`xl-${i}`}
                x={p.x}
                y={H - 6}
                textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
                fontFamily="Geist Mono, ui-monospace, monospace"
                fontSize="10"
                fill="var(--text-muted)"
              >
                {p.date.slice(5)}
              </text>
            );
          })}

        {/* Hover crosshair + value bubble */}
        {hovered && (
          <>
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={PAD_TOP}
              y2={H - PAD_BOTTOM}
              stroke="var(--text-primary)"
              strokeWidth={1}
              opacity={0.35}
            />
            <circle
              cx={hovered.x}
              cy={hovered.y}
              r={3}
              fill="var(--bg-base)"
              stroke="var(--text-primary)"
              strokeWidth={1.4}
            />
          </>
        )}
      </svg>

      {hovered && (
        <div
          className="pointer-events-none absolute rounded border px-2 py-1 font-mono text-[10.5px] leading-tight"
          style={{
            left: `${(hovered.x / W) * 100}%`,
            top: 4,
            transform: 'translateX(-50%)',
            background: 'var(--bg-overlay)',
            borderColor: 'var(--border)',
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          <div className="text-text-muted">{hovered.date}</div>
          <div>{formatValue(hovered.value)}</div>
        </div>
      )}
    </div>
  );
}

function niceCeiling(n: number): number {
  if (n <= 0) return 1;
  const exp = Math.floor(Math.log10(n));
  const base = Math.pow(10, exp);
  const m = n / base;
  if (m <= 1) return 1 * base;
  if (m <= 2) return 2 * base;
  if (m <= 5) return 5 * base;
  return 10 * base;
}
