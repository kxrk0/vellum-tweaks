import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { RunnerSentinelCall, SentinelView } from '@shared/types';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useLocaleStore, useT } from '@/i18n';
import { SentinelProposalItem, sentinelStatus, weekLine } from './SentinelSection';
import { useRemoteFleet } from '@/stores/remote-fleet';

/**
 * A runner's sentinel, under that runner's tasks: the goal it keeps, and
 * what it proposes, with the same yes and no the local one has. The patrol
 * itself happens on the runner — the machine that stays on — so this only
 * reads and answers. An older `vellum serve` with no sentinel shows nothing.
 */

/** A runner is polled for its tasks every few seconds; its sentinel changes on
 *  a patrol, at most every half hour, so a minute is plenty. */
const RUNNER_SENTINEL_POLL_MS = 60_000;
const NO_SENTINEL = /no sentinel on this host|Not found/;

/** `hidden` keeps it reading while its section is folded, so Needs you still hears of it. */
export function RunnerSentinel({ runner, hidden = false }: { runner: string; hidden?: boolean }): ReactElement | null {
  const tt = useT();
  const locale = useLocaleStore((s) => s.locale);
  const [view, setView] = useState<SentinelView | null>(null);
  const [absent, setAbsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const setShared = useRemoteFleet((s) => s.setSentinel);
  useEffect(() => {
    setShared(runner, absent ? null : view);
  }, [runner, view, absent, setShared]);
  useEffect(() => () => setShared(runner, null), [runner, setShared]);

  const read = useCallback(async (): Promise<void> => {
    try {
      setView(await window.api.remote.sentinelGet(runner));
      setAbsent(false);
    } catch (err) {
      // An older runner, or one whose agent did not start: nothing to show.
      if (NO_SENTINEL.test(unwrapIpcError(err))) setAbsent(true);
    }
  }, [runner]);

  useEffect(() => {
    void read();
    const id = setInterval(() => void read(), RUNNER_SENTINEL_POLL_MS);
    return () => clearInterval(id);
  }, [read]);

  const call = async (key: string, c: RunnerSentinelCall): Promise<void> => {
    setBusy(key);
    try {
      setView(await window.api.remote.sentinelCall(runner, c));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(null);
    }
  };

  if (absent || !view || hidden) return null;
  const openSettings = (): void => {
    window.dispatchEvent(new CustomEvent('vlm:open-sentinel', { detail: { runner } }));
  };
  if (!view.config) {
    return (
      <div className="vlm-sentinel-body">
        <button type="button" className="vlm-sentinel-link" onClick={openSettings}>
          {tt('sentinel.runnerSetGoal')}
        </button>
      </div>
    );
  }
  const open = view.proposals.filter((p) => p.state === 'open');
  const running = view.proposals.filter((p) => p.state === 'started' && !p.outcome).length;
  return (
    <div className="vlm-sentinel-body">
      <button type="button" className="vlm-sentinel-goal" onClick={openSettings} title={view.config.goal}>
        {view.config.goal}
      </button>
      {view.progress && <p className="vlm-sentinel-progress">{view.progress.text}</p>}
      <p className="vlm-sentinel-note">{sentinelStatus(view, Date.now(), locale, tt)}</p>
      {weekLine(view, tt) && <p className="vlm-sentinel-note">{weekLine(view, tt)}</p>}
      {running > 0 && <p className="vlm-sentinel-note">{tt('sentinel.runnerWorking', { count: running })}</p>}
      {open.map((p) => (
        <SentinelProposalItem
          key={p.id}
          proposal={p}
          busy={busy === p.id}
          onStart={(edit) => void call(p.id, { action: 'start', id: p.id, ...(edit ? { edit } : {}) })}
          onDismiss={(reason) => void call(p.id, { action: 'dismiss', id: p.id, reason })}
        />
      ))}
    </div>
  );
}
