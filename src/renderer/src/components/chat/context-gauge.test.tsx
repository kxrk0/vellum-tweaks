import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import type { ContextBreakdown } from '@shared/types';
import { ContextGauge } from './ContextGauge';

/**
 * The meter draws the point compaction ACTUALLY fires.
 *
 * `autoCompactAt` used to be the flat 0.75 the compactor's ratio names, and
 * the gauge drew that. Auto-compact has an absolute ceiling beside the ratio,
 * so on a model declaring 1,000,000 tokens it fires at 0.15 — and the app
 * said "16% used" in calm ink at the exact moment the harness compacted.
 *
 * The "approaching" tier was a fixed 0.7, which against a 0.15 compaction
 * point sits PAST danger: the two tiers came out in the wrong order on exactly
 * the windows that needed them.
 */

let breakdown: ContextBreakdown | null = null;

beforeEach(() => {
  cleanup();
  breakdown = null;
  (window as unknown as { api: unknown }).api = {
    context: {
      // The gauge clears its reading and re-seeds from here on mount — a
      // reading from a chat the user has left is worse than none.
      getBreakdown: () => Promise.resolve(breakdown),
      onUsageUpdate: () => () => {},
      compactNow: () => Promise.resolve(),
    },
  };
});

function base(over: Partial<ContextBreakdown>): ContextBreakdown {
  return {
    current: 1_000,
    max: 100_000,
    provider: 'anthropic',
    model: 'm',
    sections: [],
    autoCompactAt: 0.75,
    compacting: false,
    ...over,
  } as ContextBreakdown;
}

async function show(over: Partial<ContextBreakdown>): Promise<HTMLElement> {
  breakdown = base(over);
  await act(async () => {
    render(<ContextGauge />);
  });
  return screen.getByRole('button');
}

/** The tier is drawn as inline colour, not a class. */
const ink = (el: HTMLElement): string => el.style.color;

describe('ContextGauge tiers', () => {
  it('is calm well below the compaction point', async () => {
    const el = await show({ current: 10_000, max: 100_000, autoCompactAt: 0.75 });
    expect(el.title).toMatch(/10%/);
  });

  it('warns on a 1M window at the point that window actually compacts', async () => {
    // 155k of 1M is 16% — calm under the old flat 0.7/0.75 tiers, and the
    // moment the harness compacts.
    const calm = ink(await show({ current: 10_000, max: 1_000_000, autoCompactAt: 0.15 }));
    expect(calm).toBe('');
    cleanup();
    const hot = ink(await show({ current: 155_000, max: 1_000_000, autoCompactAt: 0.15 }));
    expect(hot).toBe('var(--warning)');
  });

  it('reports the window-specific point, not a constant', async () => {
    const el = await show({ current: 155_000, max: 1_000_000, autoCompactAt: 0.15 });
    expect(el.title).toMatch(/16%/);
    expect(el.title).toMatch(/15%/);
  });

  it('says nothing at all without a reading', async () => {
    breakdown = null;
    await act(async () => {
      render(<ContextGauge />);
    });
    expect(screen.queryByRole('button')).toBeNull();
  });
});
