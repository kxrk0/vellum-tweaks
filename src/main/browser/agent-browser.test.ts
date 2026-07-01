import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-browser-test' }, BrowserWindow: class {} }));

import { awaitNavigation, type NavigationEvents } from './agent-browser';

const asEvents = (ee: EventEmitter): NavigationEvents => ee as unknown as NavigationEvents;

describe('awaitNavigation — no listener leak across navigations', () => {
  it('detaches BOTH listeners after a successful load', async () => {
    const ee = new EventEmitter();
    const p = awaitNavigation(asEvents(ee), () => Promise.resolve(), 'http://x');
    ee.emit('did-finish-load');
    await p;
    expect(ee.listenerCount('did-finish-load')).toBe(0);
    expect(ee.listenerCount('did-fail-load')).toBe(0);
  });

  it('detaches BOTH listeners after a real main-frame failure', async () => {
    const ee = new EventEmitter();
    const p = awaitNavigation(asEvents(ee), () => Promise.resolve(), 'http://x');
    ee.emit('did-fail-load', {}, -100, 'CONNECTION_REFUSED', 'http://x', true);
    await expect(p).rejects.toThrow(/CONNECTION_REFUSED/);
    expect(ee.listenerCount('did-finish-load')).toBe(0);
    expect(ee.listenerCount('did-fail-load')).toBe(0);
  });

  it('ignores ERR_ABORTED (-3) and sub-frame failures, then resolves on the real load', async () => {
    const ee = new EventEmitter();
    let resolved = false;
    const p = awaitNavigation(asEvents(ee), () => Promise.resolve(), 'http://x').then(() => {
      resolved = true;
    });
    ee.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'http://x', true); // benign redirect
    ee.emit('did-fail-load', {}, -100, 'oops', 'http://x', false); // sub-frame
    expect(resolved).toBe(false); // neither settled
    ee.emit('did-finish-load');
    await p;
    expect(resolved).toBe(true);
  });

  it('a stale event after settle is a harmless no-op (listeners already gone)', async () => {
    const ee = new EventEmitter();
    const p = awaitNavigation(asEvents(ee), () => Promise.resolve(), 'http://x');
    ee.emit('did-finish-load');
    await p;
    expect(() => ee.emit('did-finish-load')).not.toThrow();
    expect(ee.listenerCount('did-finish-load')).toBe(0);
  });

  it('rejects when loadURL fails for a non-ERR_ABORTED reason', async () => {
    const ee = new EventEmitter();
    const p = awaitNavigation(asEvents(ee), () => Promise.reject(new Error('ERR_NAME_NOT_RESOLVED')), 'http://x');
    await expect(p).rejects.toThrow(/ERR_NAME_NOT_RESOLVED/);
    expect(ee.listenerCount('did-fail-load')).toBe(0);
  });
});
