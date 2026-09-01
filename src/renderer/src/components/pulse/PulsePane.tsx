import { useEffect, useState } from 'react';
import { usePulse } from '@/stores/pulse';
import { SessionCard } from './cards/SessionCard';
import { SpendCard } from './cards/SpendCard';
import { GitCard } from './cards/GitCard';
import { AuditCard } from './cards/AuditCard';
import { WatcherCard } from './cards/WatcherCard';
import { AgentsCard } from './cards/AgentsCard';
import { ActivityCard } from './cards/ActivityCard';
import { ToolStatsCard } from './cards/ToolStatsCard';
import { CrashesCard } from './cards/CrashesCard';

function SkeletonCard() {
  return (
    <div className="vlm-surface-card p-[14px] animate-pulse">
      <div className="mb-3 h-2.5 w-16 rounded bg-[var(--vlm-soft-bg-hover)]" />
      <div className="h-4 w-3/4 rounded bg-[var(--vlm-soft-bg-hover)]" />
      <div className="mt-2 h-3 w-1/2 rounded bg-[var(--vlm-soft-bg)]" />
    </div>
  );
}

/**
 * Isolated age-since-snapshot ticker. Owns its own 1s setInterval so the
 * parent PulsePane doesn't re-render every second — without this, every
 * card on the dashboard re-rendered every second even if its slice of the
 * snapshot hadn't changed.
 */
function SnapshotAge({ ts }: { ts: number }) {
  const [age, setAge] = useState(() => Math.floor((Date.now() - ts) / 1000));
  useEffect(() => {
    setAge(Math.floor((Date.now() - ts) / 1000));
    const id = setInterval(
      () => setAge(Math.floor((Date.now() - ts) / 1000)),
      1000
    );
    return () => clearInterval(id);
  }, [ts]);
  return (
    <span className="ml-auto rounded px-1.5 py-0.5 bg-[var(--vlm-soft-bg)] font-mono text-[10px] text-text-tertiary tabular-nums">
      {age}s ago
    </span>
  );
}

export function PulsePane() {
  const snapshot = usePulse((s) => s.snapshot);
  const hydrated = usePulse((s) => s.hydrated);
  const init = usePulse((s) => s.init);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    init().then((fn) => { unsub = fn; }).catch(() => {});
    return () => { unsub?.(); };
  }, [init]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sticky header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border-faint px-3 py-2">
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          PULSE
        </span>
        <span
          className="h-1.5 w-1.5 rounded-full shrink-0"
          style={{ backgroundColor: hydrated ? 'var(--success)' : 'var(--text-tertiary)' }}
          aria-label={hydrated ? 'Live' : 'Loading'}
        />
        {snapshot && <SnapshotAge ts={snapshot.ts} />}
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {!hydrated ? (
          <div className="flex flex-col gap-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <SessionCard />
            <SpendCard />
            <GitCard />
            <AuditCard />
            <WatcherCard />
            <AgentsCard />
            <ActivityCard />
            <ToolStatsCard />
            <CrashesCard />
          </div>
        )}
      </div>
    </div>
  );
}
