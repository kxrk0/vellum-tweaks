import { describe, it, expect, vi, beforeEach } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...a: unknown[]) => unknown) => handlers.set(channel, fn),
  },
}));

import { IPC } from '@shared/ipc-channels';
import { registerSecretsHandlers } from './secrets';
import type { SecretStore } from '../secrets';

/**
 * No channel in this namespace may hand a key to the renderer.
 *
 * That is the module's own rule — "a renderer XSS (malicious markdown, a
 * compromised extension/webview) could otherwise read every provider key via
 * this channel" — and nothing checked it. The agent and the stream code read
 * the real key from `SecretStore` in the main process; the renderer needs to
 * know only WHICH providers are configured.
 *
 * The property holds today, and this is what says so if a seventh handler is
 * added. It is exactly the shape the doc was worried about: a `GetKey` that
 * returns the string, added because some panel wanted to show it.
 *
 * The `maskKey` helper the header was written around went with this test. It
 * was declared and called from nowhere, and it described a "masked hint the
 * UI can show" that no channel provides and no surface asks for — the
 * desktop's reveal toggle flips an input the user is TYPING into between
 * `password` and `text`, which is their own keystrokes and not a stored
 * secret. The CLI has its own `maskKey` in `bridge/secret-store.ts`; that one
 * is live and tested, and it prints to a terminal rather than crossing a
 * bridge.
 */

const KEY = 'sk-ant-THISISTHESECRET0123456789';
const WSKEY = 'sk-or-v1-WORKSPACESECRET987654321';

function fakeStore(): SecretStore {
  return {
    setApiKey: vi.fn(async () => undefined),
    deleteApiKey: vi.fn(async () => undefined),
    listConfiguredProviders: vi.fn(async () => ['anthropic', 'openrouter']),
    listWorkspaceScopedProviders: vi.fn(async () => ['openrouter']),
    // Present so a handler that reached for it would get something to leak.
    getApiKey: vi.fn(async () => KEY),
  } as unknown as SecretStore;
}

beforeEach(() => {
  handlers.clear();
  registerSecretsHandlers(fakeStore());
});

describe('the Secrets namespace', () => {
  it('registers every channel the namespace declares', () => {
    // The guard on the guard: the sweep below can only speak for handlers
    // that were registered, so a channel added to `IPC.Secrets` and wired
    // nowhere has to fail here rather than pass silently.
    const declared = Object.values(IPC.Secrets);
    expect(declared.length).toBeGreaterThan(3);
    expect([...handlers.keys()].sort()).toEqual([...declared].sort());
  });

  it('returns no key material from any handler', async () => {
    const args: Record<string, unknown[]> = {
      [IPC.Secrets.SetKey]: ['anthropic', KEY],
      [IPC.Secrets.DeleteKey]: ['anthropic'],
      [IPC.Secrets.ListConfigured]: [],
      [IPC.Secrets.SetWorkspaceKey]: ['openrouter', WSKEY, '/work/repo'],
      [IPC.Secrets.DeleteWorkspaceKey]: ['openrouter', '/work/repo'],
      [IPC.Secrets.ListWorkspaceKeys]: ['/work/repo'],
    };

    for (const [channel, fn] of handlers) {
      const result = await fn({}, ...(args[channel] ?? []));
      const text = JSON.stringify(result ?? null);
      expect(text, `${channel} returned the key`).not.toContain(KEY);
      expect(text, `${channel} returned the workspace key`).not.toContain(WSKEY);
      // Not even a tail of it: four characters is what identifies which key
      // is configured, and the renderer has no use for that either.
      expect(text, `${channel} returned a tail of the key`).not.toContain(KEY.slice(-4));
    }
  });

  it('answers which providers are configured, which is what the UI needs', async () => {
    const list = await handlers.get(IPC.Secrets.ListConfigured)!({});
    expect(list).toEqual(['anthropic', 'openrouter']);
    const ws = await handlers.get(IPC.Secrets.ListWorkspaceKeys)!({}, '/work/repo');
    expect(ws).toEqual(['openrouter']);
  });

  it('reports a store failure as false rather than throwing at the bridge', async () => {
    // An unhandled rejection here reaches the renderer as a rejected invoke
    // with the error's message, and a SecretStore error can name the path it
    // was writing to.
    handlers.clear();
    registerSecretsHandlers({
      setApiKey: vi.fn(async () => {
        throw new Error(`EACCES: /home/dev/.config/vellum/secrets.json`);
      }),
      deleteApiKey: vi.fn(async () => {
        throw new Error('nope');
      }),
      listConfiguredProviders: vi.fn(async () => {
        throw new Error('nope');
      }),
      listWorkspaceScopedProviders: vi.fn(async () => {
        throw new Error('nope');
      }),
    } as unknown as SecretStore);

    await expect(handlers.get(IPC.Secrets.SetKey)!({}, 'anthropic', KEY)).resolves.toBe(false);
    await expect(handlers.get(IPC.Secrets.DeleteKey)!({}, 'anthropic')).resolves.toBe(false);
    await expect(handlers.get(IPC.Secrets.ListConfigured)!({})).resolves.toEqual([]);
    await expect(handlers.get(IPC.Secrets.ListWorkspaceKeys)!({}, '/w')).resolves.toEqual([]);
  });

  it('passes the workspace path through so a scoped key is scoped', async () => {
    const store = fakeStore();
    handlers.clear();
    registerSecretsHandlers(store);
    await handlers.get(IPC.Secrets.SetWorkspaceKey)!({}, 'openrouter', WSKEY, '/work/repo');
    expect(store.setApiKey).toHaveBeenCalledWith('openrouter', WSKEY, '/work/repo');
    await handlers.get(IPC.Secrets.DeleteWorkspaceKey)!({}, 'openrouter', '/work/repo');
    expect(store.deleteApiKey).toHaveBeenCalledWith('openrouter', '/work/repo');
  });

  it('keeps the global variants global', async () => {
    const store = fakeStore();
    handlers.clear();
    registerSecretsHandlers(store);
    await handlers.get(IPC.Secrets.SetKey)!({}, 'anthropic', KEY);
    // No third argument: a global key must not land under a workspace.
    expect(store.setApiKey).toHaveBeenCalledWith('anthropic', KEY);
  });
});
