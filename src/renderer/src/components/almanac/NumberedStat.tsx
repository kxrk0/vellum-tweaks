import type { ReactNode } from 'react';
import { IndexNumeral } from './IndexNumeral';

interface Props {
  index: number;
  label: string;
  /** Big numeric value, e.g. "12", "%47", "Yönetici". */
  value: string;
  /** Suffix unit, e.g. "/ 78", "GB", "ALİT". Renders muted next to the value. */
  unit?: string;
  /** Small inline icon at the start of the label row. */
  icon?: ReactNode;
  /** Tint the value/icon with the warning color when something is off. */
  accent?: boolean;
}

/**
 * Almanac stat tile — replaces the InlineStat used previously on the
 * Dashboard. Composition reads like a printed reference entry:
 *
 *   № 01  AKTİF TWEAK
 *         12   / 78
 */
export function NumberedStat({ index, label, value, unit, icon, accent }: Props) {
  return (
    <div
      className="vlm-bevel relative overflow-hidden rounded-2xl border px-4 py-3.5"
      style={{
        borderColor: 'var(--border-subtle)',
        background:
          'linear-gradient(180deg, rgba(26, 26, 26, 0.55) 0%, rgba(16, 16, 16, 1) 100%)'
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IndexNumeral value={index} size="xs" />
          <span
            className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.2em]"
            style={{
              color: accent ? 'var(--warning)' : 'var(--text-tertiary)'
            }}
          >
            {label}
          </span>
        </div>
        {icon && (
          <span
            className="grid h-5 w-5 place-items-center rounded-md"
            style={{
              background: 'rgba(255, 255, 255, 0.08)',
              color: accent ? 'var(--warning)' : 'var(--accent-soft)'
            }}
          >
            {icon}
          </span>
        )}
      </div>
      <div className="vlm-numeral-fade mt-2 flex items-baseline gap-1.5">
        <span
          className="font-display text-[26px] font-semibold leading-none tracking-[-0.02em]"
          style={{ color: accent ? 'var(--warning)' : 'var(--text-primary)' }}
        >
          {value}
        </span>
        {unit && (
          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-text-tertiary">
            {unit}
          </span>
        )}
      </div>
    </div>
  );
}
