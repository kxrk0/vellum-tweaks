import { Eye } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import type { PulseWatcherEntry } from '@shared/types';
import { t } from '@/i18n';

function relativeTime(ts: number): string {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 10) return t('time.justNow');
  if (diff < 60) return t('time.secondsAgo', { count: diff });
  const m = Math.floor(diff / 60);
  if (m < 60) return t('time.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  return t('time.hoursAgo', { count: h });
}

function basename(p: string): string {
  return p.replace(/\\/g, '/').split('/').pop() ?? p;
}

const KIND_GLYPH: Record<PulseWatcherEntry['kind'], string> = {
  created: '+',
  modified: '~',
  deleted: '-',
};

const KIND_COLOR: Record<PulseWatcherEntry['kind'], string> = {
  created: '#4ade80',
  modified: 'var(--text-tertiary)',
  deleted: '#ef4444',
};

export function WatcherCard() {
  const watcher = usePulse((s) => s.snapshot?.watcher);
  const entries = watcher?.slice(0, 5) ?? [];

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <Eye size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          WATCHER
        </span>
      </div>

      {/* Body */}
      {entries.length === 0 ? (
        <span className="text-[12px] text-text-tertiary">{t('pulse.noChanges')}</span>
      ) : (
        <div className="flex flex-col gap-1">
          {entries.map((e, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span
                className="shrink-0 font-mono text-[12px] font-medium w-3 text-center"
                style={{ color: KIND_COLOR[e.kind] }}
              >
                {KIND_GLYPH[e.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text-secondary">
                {basename(e.path)}
              </span>
              <span className="vlm-mono-caps text-[10px] text-text-tertiary shrink-0">
                {relativeTime(e.ts)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
