import { describe, it, expect, vi, beforeEach } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
const saved = vi.hoisted(() => ({ patches: [] as unknown[] }));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...a: unknown[]) => unknown) => handlers.set(channel, fn),
  },
}));
vi.mock('../settings/app-settings', () => ({
  loadAppSettingsSync: () => ({ remoteRunners: [] }),
  saveAppSettings: (patch: unknown) => {
    saved.patches.push(patch);
    return patch;
  },
}));

import { IPC } from '@shared/ipc-channels';
import { normalizeRunnerUrl } from './remote-url';
import { registerRemoteHandlers } from './remote';
import type { SecretStore } from '../secrets';

/**
 * A runner URL is a credential-shaped field that lands in plaintext.
 *
 * `remote.ts` accepted anything matching `/^https?:\/\//i` and stored the
 * string verbatim. `saveAppSettings` writes it to `app-settings.json`, which
 * that module's own header says is the file the token deliberately does NOT
 * live in — "the token is stored in the DPAPI-backed SecretStore, never in
 * app-settings JSON". A URL carrying userinfo, or a `?token=`, is a
 * credential in exactly that file, and tunnels and hosted proxies hand people
 * URLs in that shape.
 *
 * The same missing check breaks the endpoint. Every call builds
 * `${url}/v1/chat/send` by concatenation, so a query or fragment corrupts the
 * route and the only symptom is "Could not reach …", which sends the user to
 * check a tunnel that was never the problem.
 *
 * The plain `fetch` here is deliberate and stays — the SSRF guard blocks
 * loopback, which is exactly where a tunnelled runner lives, and the URL is
 * user-configured rather than model-controlled. That exemption was checked
 * rather than assumed: the model reaches tools, not IPC, and `Remote.Save` is
 * only callable from the renderer.
 */

describe('normalizeRunnerUrl', () => {
  it('keeps an ordinary loopback runner', () => {
    expect(normalizeRunnerUrl('http://127.0.0.1:3839')).toBe('http://127.0.0.1:3839');
  });

  it('keeps a path prefix, which a reverse proxy needs', () => {
    expect(normalizeRunnerUrl('https://host/vellum')).toBe('https://host/vellum');
  });

  it('strips a trailing slash so the join has exactly one', () => {
    expect(normalizeRunnerUrl('http://127.0.0.1:3839/')).toBe('http://127.0.0.1:3839');
    expect(normalizeRunnerUrl('https://host/vellum//')).toBe('https://host/vellum');
  });

  it('refuses a URL carrying a username or password', () => {
    expect(() => normalizeRunnerUrl('https://alice:s3cr3t@host/')).toThrow(/username or password/);
    expect(() => normalizeRunnerUrl('https://alice@host/')).toThrow(/username or password/);
  });

  it('says WHY, naming the file and the place the credential belongs', () => {
    // A refusal with no way forward costs the user the guess.
    try {
      normalizeRunnerUrl('https://alice:s3cr3t@host/');
      throw new Error('should have thrown');
    } catch (e) {
      const m = (e as Error).message;
      expect(m).toContain('plaintext');
      expect(m).toContain('runner token');
    }
  });

  it('refuses a query string, which would corrupt the route', () => {
    expect(() => normalizeRunnerUrl('https://host/api?token=abc')).toThrow(/query string/);
  });

  it('refuses a fragment for the same reason', () => {
    expect(() => normalizeRunnerUrl('https://host#frag')).toThrow(/fragment/);
  });

  it('refuses a non-http scheme', () => {
    expect(() => normalizeRunnerUrl('file:///etc/passwd')).toThrow(/http\(s\)/);
    expect(() => normalizeRunnerUrl('ws://host')).toThrow(/http\(s\)/);
  });

  it('refuses something that is not a URL at all', () => {
    expect(() => normalizeRunnerUrl('not a url')).toThrow(/is not a URL/);
    expect(() => normalizeRunnerUrl('   ')).toThrow(/required/);
  });
});

describe('the Save handler uses it', () => {
  const secrets = {
    setKey: vi.fn(async () => undefined),
    deleteKey: vi.fn(async () => undefined),
    getKey: vi.fn(async () => 'tok'),
  } as unknown as SecretStore;

  beforeEach(() => {
    handlers.clear();
    saved.patches.length = 0;
    vi.mocked(secrets.setKey).mockClear();
    vi.mocked(secrets.deleteKey).mockClear();
    registerRemoteHandlers(secrets, () => null, async () => null);
  });

  it('stores the normalised URL, not what was typed', async () => {
    await handlers.get(IPC.Remote.Save)!({}, {
      name: 'box',
      url: 'http://127.0.0.1:3839/',
      token: 't',
    });
    expect(saved.patches).toEqual([{ remoteRunners: [{ name: 'box', url: 'http://127.0.0.1:3839' }] }]);
  });

  it('refuses a credential-bearing URL before anything is written', async () => {
    await expect(
      handlers.get(IPC.Remote.Save)!({}, {
        name: 'box',
        url: 'https://alice:s3cr3t@host/',
        token: 't',
      }),
    ).rejects.toThrow(/username or password/);
    // The order is the point: nothing reaches app-settings.json, and no
    // token is written for a runner that was never saved.
    expect(saved.patches).toEqual([]);
    expect(secrets.setKey).not.toHaveBeenCalled();
  });

  it('still refuses a nameless runner', async () => {
    await expect(
      handlers.get(IPC.Remote.Save)!({}, { name: '', url: 'http://h', token: 't' }),
    ).rejects.toThrow(/name/i);
  });

  it('still requires a token', async () => {
    await expect(
      handlers.get(IPC.Remote.Save)!({}, { name: 'box', url: 'http://h', token: '' }),
    ).rejects.toThrow(/token/i);
  });
});
