import { describe, it, expect, vi } from 'vitest';
import { shutdownSequence } from './lsp-client';

describe('shutdownSequence — always force-kills', () => {
  it('runs request → notify → kill on a clean shutdown', async () => {
    const order: string[] = [];
    await shutdownSequence({
      request: async () => {
        order.push('request');
      },
      notify: () => order.push('notify'),
      kill: () => order.push('kill')
    });
    expect(order).toEqual(['request', 'notify', 'kill']);
  });

  it('still kills when the shutdown request rejects (server already dead)', async () => {
    let killed = false;
    let notified = false;
    await shutdownSequence({
      request: () => Promise.reject(new Error('EPIPE')),
      notify: () => {
        notified = true;
      },
      kill: () => {
        killed = true;
      }
    });
    expect(killed).toBe(true);
    expect(notified).toBe(false); // notify is skipped when request throws
  });

  it('kills after the timeout when the server never answers shutdown (the hang fix)', async () => {
    vi.useFakeTimers();
    try {
      let killed = false;
      const p = shutdownSequence(
        {
          request: () => new Promise<void>(() => {}), // never resolves
          notify: () => {},
          kill: () => {
            killed = true;
          }
        },
        2000
      );
      // Before the timeout the kill must NOT have happened yet.
      await vi.advanceTimersByTimeAsync(1999);
      expect(killed).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      await p;
      expect(killed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
