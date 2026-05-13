interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  stroke?: string;
  fillBelow?: boolean;
}

/**
 * Pure-SVG mini line chart. No external deps.
 * Normalizes values to the viewbox; renders a flat baseline when all zero.
 */
export function Sparkline({
  values,
  width = 120,
  height = 32,
  stroke = 'currentColor',
  fillBelow = false,
}: SparklineProps) {
  if (values.length === 0) return null;

  const max = Math.max(...values);
  const padV = 2;
  const usableH = height - padV * 2;

  // Map a value to a y coordinate (SVG y grows downward)
  const toY = (v: number): number =>
    max === 0 ? height - padV : padV + usableH - (v / max) * usableH;

  const stepX = values.length > 1 ? width / (values.length - 1) : 0;

  const points = values.map((v, i) => {
    const x = values.length === 1 ? width / 2 : i * stepX;
    return `${x.toFixed(2)},${toY(v).toFixed(2)}`;
  });

  const polylinePoints = points.join(' ');

  // Area fill path: polyline + drop to bottom-right + bottom-left
  const firstX = values.length === 1 ? width / 2 : 0;
  const lastX = values.length === 1 ? width / 2 : (values.length - 1) * stepX;
  const fillPath = `M ${firstX.toFixed(2)},${toY(values[0]!).toFixed(2)} L ${polylinePoints.replace(/^\S+ /, '')} L ${lastX.toFixed(2)},${height} L ${firstX.toFixed(2)},${height} Z`;

  const gradientId = `spark-fill-${Math.random().toString(36).slice(2, 7)}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', overflow: 'visible' }}
    >
      {fillBelow && (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="white" stopOpacity="0.06" />
              <stop offset="100%" stopColor="white" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={fillPath} fill={`url(#${gradientId})`} />
        </>
      )}
      <polyline
        points={polylinePoints}
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
