interface Props {
  /** Estimated bytes — drives the bar fill against `maxBytes`. */
  bytes: number;
  /** The largest expected value in this group; defines the 100% fill point. */
  maxBytes: number;
}

function formatBytes(b: number): string {
  if (b <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log10(b) / 3));
  const v = b / 10 ** (i * 3);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/**
 * Calibre — a small weight bar showing how much space a cleanup target is
 * estimated to reclaim. Renders a mono caps "~ 1.2 GB" label above a 100px
 * gradient bar (bronze→mauve fill against a faint track).
 */
export function WeightBar({ bytes, maxBytes }: Props) {
  const ratio = maxBytes > 0 ? Math.min(1, Math.max(0, bytes / maxBytes)) : 0;
  return (
    <div className="flex w-[120px] flex-col items-end gap-1">
      <span
        className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em]"
        style={{ color: 'var(--text-secondary)' }}
      >
        ~ {formatBytes(bytes)}
      </span>
      <div
        className="relative h-1 w-full overflow-hidden rounded-full"
        style={{ background: 'rgba(255, 255, 255, 0.1)' }}
      >
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-out"
          style={{
            width: `${ratio * 100}%`,
            background: 'linear-gradient(90deg, #ffffff 0%, #d4d4d4 100%)',
            boxShadow: '0 0 6px rgba(255,255,255,0.35)'
          }}
        />
      </div>
    </div>
  );
}
