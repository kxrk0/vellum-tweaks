import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import type { IndexProgress, IndexStatus } from '@shared/types';

interface ChipState {
  running: boolean;
  current: number;
  total: number;
  count: number;
  model: string;
  lastReindex: Date | null;
}

const EMPTY: ChipState = {
  running: false,
  current: 0,
  total: 0,
  count: 0,
  model: '',
  lastReindex: null
};

interface Props {
  onOpenSettings: () => void;
}

export function IndexProgressChip({ onOpenSettings }: Props) {
  const [state, setState] = useState<ChipState>(EMPTY);
  const modelRef = useRef('');

  useEffect(() => {
    const api = window.api?.index;
    if (!api) return;

    let alive = true;

    // Seed with current status on mount.
    api.getStatus().then((s: IndexStatus) => {
      if (!alive) return;
      modelRef.current = s.progress.state !== 'idle' ? modelRef.current : modelRef.current;
      setState((prev) => ({
        ...prev,
        running: s.progress.state === 'running',
        current: s.progress.current,
        total: s.progress.total,
        count: s.count
      }));
    }).catch(() => {/* no index session yet */});

    // Live progress.
    const offProgress = api.onProgress((p: IndexProgress) => {
      if (!alive) return;
      const wasRunning = p.state === 'running';
      setState((prev) => ({
        ...prev,
        running: wasRunning,
        current: p.current,
        total: p.total,
        lastReindex: wasRunning ? prev.lastReindex : new Date()
      }));
    });

    return () => {
      alive = false;
      offProgress();
    };
  }, []);

  const hasData = state.count > 0 || state.running;
  if (!hasData && !state.running) return null;

  const tooltipParts: string[] = [];
  if (state.model) tooltipParts.push(state.model);
  if (state.lastReindex) {
    tooltipParts.push(`Last indexed: ${state.lastReindex.toLocaleTimeString()}`);
  }
  if (state.count > 0) tooltipParts.push(`${state.count.toLocaleString()} chunks`);
  const tooltip = tooltipParts.length > 0
    ? tooltipParts.join(' · ')
    : 'Semantic index — Settings → Index';

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      title={tooltip}
      aria-label={tooltip}
      className={cn('vlm-index-chip app-region-no-drag', state.running && 'is-running')}
    >
      {state.running ? (
        <span className="vlm-index-chip-text">
          {state.current}/{state.total}
        </span>
      ) : (
        <span className="vlm-index-chip-text">
          <span className="vlm-index-chip-check" aria-hidden>✓</span>{' '}
          {state.count.toLocaleString()}
        </span>
      )}
    </button>
  );
}
