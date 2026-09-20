import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AppSettings } from '@shared/types';
import { configChanges, announceConfigChange, setConfigHooks } from './config-change';

/**
 * `ConfigChange`, the last hook event with a plumbing fix.
 *
 * `saveAppSettings` is the one place the file is written — nine call sites go
 * through it — but what they write is not all configuration. Four of the keys
 * are SESSION BOOKKEEPING: `lastActiveChatId` is written on every chat switch,
 * `lastWorkspace` on every folder change, `lastProvider`/`lastModel` whenever
 * a model is picked. Announcing those would run a user's hook on every chat
 * switch, which is the wall a naive `FileChanged` would be, in a different
 * coat. So the fold below decides what counts, and it is a fold rather than
 * two lines inside the writer because that decision is the whole feature.
 */

const BASE: AppSettings = {
  hardwareAcceleration: true,
  autoUpdate: true,
  lastProvider: null,
  lastModel: null,
  lastWorkspace: null,
  lastActiveChatId: null,
  anthropic1MContext: false,
};

afterEach(() => setConfigHooks(null));

describe('configChanges', () => {
  it('reports a setting the user actually changed', () => {
    expect(configChanges(BASE, { ...BASE, autoUpdate: false })).toEqual([
      { key: 'autoUpdate', value: false },
    ]);
  });

  it('says nothing when the write changed nothing', () => {
    // saveAppSettings merges a patch onto the current file, so a patch that
    // re-states a value is an ordinary no-op write.
    expect(configChanges(BASE, { ...BASE })).toEqual([]);
  });

  it('ignores the four keys that record where the session was', () => {
    const next: AppSettings = {
      ...BASE,
      lastActiveChatId: 'chat_123',
      lastWorkspace: 'C:/work/beta',
      lastProvider: 'openai',
      lastModel: 'gpt-4o',
    };
    expect(configChanges(BASE, next)).toEqual([]);
  });

  it('reports the settings out of a mixed write', () => {
    const next: AppSettings = { ...BASE, lastActiveChatId: 'chat_9', autoContext: true };
    expect(configChanges(BASE, next)).toEqual([{ key: 'autoContext', value: true }]);
  });

  it('sees a value cleared', () => {
    const before: AppSettings = { ...BASE, failoverModel: 'gpt-4o-mini' };
    const after: AppSettings = { ...BASE, failoverModel: null };
    expect(configChanges(before, after)).toEqual([{ key: 'failoverModel', value: null }]);
  });

  it('compares a structured setting by value, not by identity', () => {
    const runners = [{ name: 'beta', url: 'http://127.0.0.1:3839' }];
    const before: AppSettings = { ...BASE, remoteRunners: runners };
    const same: AppSettings = { ...BASE, remoteRunners: [{ ...runners[0]! }] };
    expect(configChanges(before, same)).toEqual([]);
    const added: AppSettings = {
      ...BASE,
      remoteRunners: [...runners, { name: 'gamma', url: 'http://127.0.0.1:4000' }],
    };
    expect(configChanges(before, added).map((c) => c.key)).toEqual(['remoteRunners']);
  });
});

describe('announceConfigChange', () => {
  it('fires ConfigChange with the keys that moved', async () => {
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    announceConfigChange(BASE, { ...BASE, autoUpdate: false, anthropic1MContext: true });
    await Promise.resolve();
    expect(fire).toHaveBeenCalledTimes(1);
    const [event, payload] = fire.mock.calls[0]!;
    expect(event).toBe('ConfigChange');
    expect(payload).toMatchObject({
      keys: ['anthropic1MContext', 'autoUpdate'],
      changed: { autoUpdate: false, anthropic1MContext: true },
    });
  });

  it('names the keys so a matcher can target one', () => {
    // HookManager.matches regex-tests `payload.name`, so a hook that only
    // cares about the API server is written the way a tool matcher is.
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    announceConfigChange(BASE, { ...BASE, apiServerEnabled: true });
    expect(fire.mock.calls[0]![1]).toMatchObject({ name: 'apiServerEnabled' });
  });

  it('stays quiet on a write that only moved bookkeeping', () => {
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    announceConfigChange(BASE, { ...BASE, lastActiveChatId: 'chat_1' });
    expect(fire).not.toHaveBeenCalled();
  });

  it('does nothing when no manager is attached', () => {
    expect(() => announceConfigChange(BASE, { ...BASE, autoUpdate: false })).not.toThrow();
  });

  it('survives a hook that rejects', async () => {
    const fire = vi.fn(async () => {
      throw new Error('the user automation blew up');
    });
    setConfigHooks({ fire });
    expect(() => announceConfigChange(BASE, { ...BASE, autoUpdate: false })).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });
});
