import { describe, it, expect, vi } from 'vitest';

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { PulseAggregator } from './aggregator';

/**
 * Pulse answers when asked. It does not push to a window that stopped looking.
 *
 * The renderer's Pulse dashboard — nine cards, a sparkline and a store — was
 * an orphaned island: nothing imported the cards, so `usePulse.init()` never
 * ran, so `api.pulse.onChanged` was never subscribed. The feature survives as
 * the `/pulse` slash command, which calls `getSnapshot()` directly and prints
 * the result into the prompt.
 *
 * Meanwhile main kept feeding it. `start()` subscribed to the spend manager,
 * the background manager and — the expensive one — `LLMAuditLog.onRecord`,
 * which fires on EVERY outbound request. Each one invalidated the cache and
 * scheduled a broadcast 250ms later, and `getSnapshot()` reads up to an hour
 * of the audit JSONL plus git status, diagnostics, tasks and subagents. Real
 * work, once per request, serialised over IPC to nobody.
 *
 * The subscriptions stay, because invalidating a 1.5s cache is what keeps
 * `/pulse` honest after a spend or a task changes. The broadcast does not.
 */

const noop = () => () => {};

function aggregator(overrides: Record<string, unknown> = {}): {
  pulse: PulseAggregator;
  sent: unknown[];
  fire: { spend: () => void; audit: () => void; background: () => void };
} {
  const sent: unknown[] = [];
  const fire = { spend: () => {}, audit: () => {}, background: () => {} };

  const win = {
    isDestroyed: () => false,
    webContents: { send: (...args: unknown[]) => sent.push(args) },
  };

  const spendManager = {
    onChange: (cb: () => void) => {
      fire.spend = cb;
      return () => {};
    },
    getLimits: () => null,
    usage: async () => null,
  };
  const llmAuditLog = {
    onRecord: (cb: () => void) => {
      fire.audit = cb;
      return () => {};
    },
    list: async () => [],
  };
  const backgroundManager = {
    onChange: (cb: () => void) => {
      fire.background = cb;
      return () => {};
    },
    list: () => [],
  };

  const pulse = new PulseAggregator(
    () => win as never,
    spendManager as never,
    llmAuditLog as never,
    { getStatus: () => null, onUpdate: noop } as never,
    {} as never,
    backgroundManager as never,
    { getRoot: () => null } as never,
    ...(overrides['tail'] as [] ?? [])
  );
  return { pulse, sent, fire };
}

describe('PulseAggregator', () => {
  it('sends nothing to the window when a request is recorded', async () => {
    const { pulse, sent, fire } = aggregator();
    pulse.start();

    fire.audit();
    fire.spend();
    fire.background();
    // Past the 250ms debounce the broadcast used to wait out.
    await new Promise((r) => setTimeout(r, 400));

    expect(sent).toEqual([]);
    pulse.stop();
  });

  it('still answers when asked', async () => {
    const { pulse } = aggregator();
    pulse.start();
    const snap = await pulse.getSnapshot();
    expect(snap).toBeTruthy();
    expect(snap.session).toBeTruthy();
    pulse.stop();
  });

  it('forgets its cache when the world changed, so /pulse is not stale', async () => {
    const { pulse, fire } = aggregator();
    pulse.start();

    const first = await pulse.getSnapshot();
    pulse.notifyChatSession({ chatId: 'c1', modelId: 'm', providerId: 'p' } as never);
    fire.spend();
    const second = await pulse.getSnapshot();

    // A fresh object, not the 1.5s-cached one.
    expect(second).not.toBe(first);
    pulse.stop();
  });

  it('keeps the bookkeeping the notifications carry', async () => {
    const { pulse } = aggregator();
    pulse.start();
    pulse.notifyToolExecuted('read_file');
    pulse.notifyToolExecuted('write_to_file');
    const snap = await pulse.getSnapshot();
    // The ring becomes counts, not names — one read and one write this hour.
    expect(snap.audit.readsLastHour).toBe(1);
    expect(snap.audit.writesLastHour).toBe(1);
    pulse.stop();
  });

  it('stops cleanly without a pending timer to fire into a dead window', () => {
    const { pulse } = aggregator();
    pulse.start();
    expect(() => pulse.stop()).not.toThrow();
  });
});
