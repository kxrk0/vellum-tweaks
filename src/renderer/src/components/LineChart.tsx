import { useId } from 'react';

interface Props {
  values: number[];
  /** Max Y value (default 100). */
  max?: number;
  height?: number;
  className?: string;
  /** Transition duration applied to the SVG path's `d` attribute (Chrome/Electron supports it). */
  animateMs?: number;
  /** Tone down everything — thinner stroke, lighter fill, no drop shadow. Used
   *  on the Dashboard where the chart should breathe rather than dominate. */
  subtle?: boolean;
}

/**
 * Lightweight responsive line chart. Pure SVG — no recharts/d3 dependency.
 *
 * Smooth flow is achieved with CSS `transition: d` on the path elements:
 * Chromium (which Electron uses) supports animating the SVG path data
 * attribute. As long as the point count stays constant between renders,
 * the line glides between samples instead of snapping.
 */
export function LineChart({
  values,
  max = 100,
  height = 180,
  className,
  animateMs = 750,
  subtle = false
}: Props) {
  const gradId = useId();
  const strokeGradId = useId();
  const padding = 12;
  const width = 600;
  const innerW = width - padding * 2;
  const innerH = height - padding * 2;

  // Pad with leading zeros so the chart has a stable point count from the
  // very first render — keeps the line transition smooth instead of "growing".
  const FIXED = 60;
  const padded =
    values.length >= FIXED
      ? values.slice(-FIXED)
      : [...new Array(FIXED - values.length).fill(values[0] ?? 0), ...values];

  const len = padded.length;
  const stepX = len > 1 ? innerW / (len - 1) : innerW;
  const points = padded.map((v, i) => {
    const x = padding + i * stepX;
    const y = padding + innerH - (Math.max(0, Math.min(max, v)) / max) * innerH;
    return [x, y] as const;
  });

  let d = `M ${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length; i += 1) {
    const [px, py] = points[i - 1]!;
    const [x, y] = points[i]!;
    const cx1 = px + stepX / 2;
    const cx2 = x - stepX / 2;
    d += ` C ${cx1} ${py}, ${cx2} ${y}, ${x} ${y}`;
  }

  const lastPoint = points[points.length - 1]!;
  const fillD = `${d} L ${lastPoint[0]} ${padding + innerH} L ${points[0]![0]} ${padding + innerH} Z`;

  const gridYs = [0, 0.25, 0.5, 0.75, 1].map((p) => padding + p * innerH);

  // CSS transition on `d`/`cx`/`cy` is non-standard but supported in Chromium.
  const transitionStyle = {
    transition: `d ${animateMs}ms cubic-bezier(0.22, 1, 0.36, 1), cx ${animateMs}ms cubic-bezier(0.22, 1, 0.36, 1), cy ${animateMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={className}
      style={{ width: '100%', height }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#50e3c2" stopOpacity={subtle ? 0.28 : 0.55} />
          <stop offset="55%" stopColor="#50e3c2" stopOpacity={subtle ? 0.1 : 0.22} />
          <stop offset="100%" stopColor="#50e3c2" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={strokeGradId} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="#50e3c2" />
          <stop offset="100%" stopColor="#7ce8d2" />
        </linearGradient>
      </defs>

      {gridYs.map((y, i) => (
        <line
          key={i}
          x1={padding}
          x2={width - padding}
          y1={y}
          y2={y}
          stroke="rgba(255,255,255,0.04)"
          strokeWidth="1"
          strokeDasharray="2 4"
        />
      ))}

      <path d={fillD} fill={`url(#${gradId})`} style={transitionStyle} />
      <path
        d={d}
        fill="none"
        stroke={`url(#${strokeGradId})`}
        strokeWidth={subtle ? 1.5 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          ...transitionStyle,
          filter: subtle ? undefined : 'drop-shadow(0 0 6px rgba(80,227,194,0.4))'
        }}
      />

      <circle
        cx={lastPoint[0]}
        cy={lastPoint[1]}
        r={subtle ? 2.5 : 3.5}
        fill="#50e3c2"
        style={transitionStyle}
      />
      {!subtle && (
        <circle
          cx={lastPoint[0]}
          cy={lastPoint[1]}
          r="6"
          fill="none"
          stroke="rgba(80,227,194,0.45)"
          strokeWidth="1.5"
          style={transitionStyle}
        />
      )}
    </svg>
  );
}
