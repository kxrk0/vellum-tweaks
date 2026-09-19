import { describe, it, expect } from 'vitest';
import { isHandlerNotReady, shouldRetryInvoke, BOOT_GRACE_MS, RETRY_STEP_MS } from './invoke-retry';

/**
 * A renderer call that arrives before its handler exists.
 *
 * `main/index.ts` calls `createWindow()` on line 523 and goes on registering
 * for another six hundred lines with awaits in between: **47 of the 57
 * `register*Handlers` groups run AFTER the window opens.** The renderer mounts
 * and starts asking while that is still happening, and whichever call is
 * unlucky gets
 *
 *   Error invoking remote method 'projects:list':
 *   Error: No handler registered for 'projects:list'
 *
 * — which is how it appears in this machine's crash log, once, as an unhandled
 * rejection in the renderer. The handler is registered; it was 632 lines late.
 *
 * Usually main finishes first because a renderer takes longer to boot. A cold
 * disk, a large workspace scan or a slow plugin load reverses that, and then
 * the call fails permanently rather than waiting a moment.
 *
 * The retry is bounded to the boot window on purpose. A channel with no
 * handler at all is a real defect — this repo keeps a `KNOWN_DOORLESS` list
 * for them — and it must keep failing fast rather than hanging for seconds
 * first.
 */

describe('isHandlerNotReady', () => {
  it('knows Electron’s sentence for it', () => {
    expect(
      isHandlerNotReady(
        new Error("Error invoking remote method 'projects:list': Error: No handler registered for 'projects:list'")
      )
    ).toBe(true);
  });

  it('is not fooled by a handler that ran and threw', () => {
    expect(isHandlerNotReady(new Error('ENOENT: no such file or directory'))).toBe(false);
    expect(isHandlerNotReady(new Error("projects:list failed: disk is full"))).toBe(false);
  });

  it('survives a rejection that is not an Error', () => {
    expect(isHandlerNotReady('No handler registered for x')).toBe(true);
    expect(isHandlerNotReady(undefined)).toBe(false);
    expect(isHandlerNotReady(null)).toBe(false);
  });
});

describe('shouldRetryInvoke', () => {
  const notReady = new Error("No handler registered for 'projects:list'");

  it('waits for a handler that is still being registered', () => {
    expect(shouldRetryInvoke(notReady, 200)).toBe(true);
  });

  it('gives up once boot is long over — a missing handler is a bug, not a wait', () => {
    expect(shouldRetryInvoke(notReady, BOOT_GRACE_MS + 1)).toBe(false);
  });

  it('never retries anything else, however early', () => {
    expect(shouldRetryInvoke(new Error('disk is full'), 0)).toBe(false);
  });

  it('retries at the boundary, not past it', () => {
    expect(shouldRetryInvoke(notReady, BOOT_GRACE_MS)).toBe(true);
    expect(shouldRetryInvoke(notReady, BOOT_GRACE_MS + RETRY_STEP_MS)).toBe(false);
  });

  it('has a grace window worth having and a step worth waiting', () => {
    // A boot slow enough to lose this race is seconds, not milliseconds; a
    // step short enough that the user never sees it is tens of milliseconds.
    expect(BOOT_GRACE_MS).toBeGreaterThanOrEqual(5_000);
    expect(BOOT_GRACE_MS).toBeLessThanOrEqual(60_000);
    expect(RETRY_STEP_MS).toBeGreaterThanOrEqual(10);
    expect(RETRY_STEP_MS).toBeLessThanOrEqual(250);
  });
});

import { withBootRetry } from './invoke-retry';

describe('withBootRetry', () => {
  /** A clock and a sleep the test drives, so the retry loop is exercised
   *  without waiting for it. */
  const harness = () => {
    let now = 0;
    const sleeps: number[] = [];
    return {
      now: () => now,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        now += ms;
      },
      advance: (ms: number) => {
        now += ms;
      },
      sleeps,
    };
  };

  it('passes a successful call straight through', async () => {
    const h = harness();
    const invoke = withBootRetry(async (ch) => `answered ${ch}`, h.now, h.sleep);
    await expect(invoke('projects:list')).resolves.toBe('answered projects:list');
    expect(h.sleeps).toEqual([]);
  });

  it('waits for a handler that arrives late, then returns its answer', async () => {
    const h = harness();
    let attempts = 0;
    const invoke = withBootRetry(
      async () => {
        attempts++;
        if (attempts < 3) throw new Error("No handler registered for 'projects:list'");
        return 'the list';
      },
      h.now,
      h.sleep
    );
    await expect(invoke('projects:list')).resolves.toBe('the list');
    expect(attempts).toBe(3);
    expect(h.sleeps).toEqual([RETRY_STEP_MS, RETRY_STEP_MS]);
  });

  it('gives up when the handler never comes, and says what it said', async () => {
    const h = harness();
    const invoke = withBootRetry(
      async () => {
        throw new Error("No handler registered for 'nothing:here'");
      },
      h.now,
      h.sleep
    );
    await expect(invoke('nothing:here')).rejects.toThrow(/No handler registered/);
    // Bounded: it stopped rather than spinning for the life of the window.
    expect(h.sleeps.length).toBeLessThanOrEqual(BOOT_GRACE_MS / RETRY_STEP_MS + 1);
  });

  it('does not retry a handler that ran and failed', async () => {
    const h = harness();
    let attempts = 0;
    const invoke = withBootRetry(
      async () => {
        attempts++;
        throw new Error('ENOENT: no such file or directory');
      },
      h.now,
      h.sleep
    );
    await expect(invoke('fs:read')).rejects.toThrow(/ENOENT/);
    expect(attempts).toBe(1);
  });

  it('stops waiting once the window is no longer booting', async () => {
    const h = harness();
    let attempts = 0;
    const invoke = withBootRetry(
      async () => {
        attempts++;
        throw new Error('No handler registered for x');
      },
      h.now,
      h.sleep
    );
    h.advance(BOOT_GRACE_MS + 1);
    await expect(invoke('x')).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  it('carries the channel and arguments through unchanged', async () => {
    const h = harness();
    const seen: unknown[][] = [];
    const invoke = withBootRetry(
      async (ch, ...args) => {
        seen.push([ch, ...args]);
        return null;
      },
      h.now,
      h.sleep
    );
    await invoke('chat:send', 'hello', { mode: 'agent' });
    expect(seen).toEqual([['chat:send', 'hello', { mode: 'agent' }]]);
  });
});
