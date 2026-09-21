import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IPC } from '@shared/ipc-channels';
import { stripComments } from '@shared/strip-comments';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

// Declared before the mock factory runs.
const handlers = new Map<string, (..._args: unknown[]) => unknown>();
const _event = {} as Electron.IpcMainInvokeEvent;

/**
 * An org policy that disables plugin installation, and the route that ignored it.
 *
 * `OrgPolicy.disablePluginInstall` is documented as "Disable plugin install
 * (lock the marketplace)", and `ipc/marketplace.ts` honours it — a
 * `Marketplace.Install` under that policy throws before the installer runs.
 *
 * There are TWO install routes. `Plugins.Install` takes a `folderPath`, a
 * `zipPath` or in-memory `zipData`, and `registerPluginHandlers` was never
 * handed the policy loader at all, so none of the three checked anything.
 *
 * Which leaves the enforcement exactly inverted. The marketplace route cannot
 * work on any machine today — there is no registry behind `${SITE_URL}/plugins.json`
 * and the bundled catalogue of fakes was deleted 2026-09-20 — so the only
 * install path that FUNCTIONS was the unguarded one, and "Install from folder"
 * in Settings → Plugins is what a user reaches for.
 *
 * The check belongs in main rather than only on the buttons: the renderer is
 * one caller of a channel, and a policy enforced by a disabled button is a
 * policy enforced by nothing.
 */
describe('Plugins.Install honours the org policy', () => {
  let host: { installFromFolder: ReturnType<typeof vi.fn>; onChange: () => void; list: () => unknown[] };
  let policy: { disablePluginInstall?: boolean } | null;

  beforeEach(async () => {
    handlers.clear();
    vi.resetModules();
    policy = null;
    host = {
      installFromFolder: vi.fn(async () => undefined),
      onChange: () => undefined,
      list: () => [],
    };
    const loader = { get: () => ({ policy, source: 'file', locks: [] }) };
    const { registerPluginHandlers } = await import('./plugins');
    registerPluginHandlers(host as never, () => null, loader as never);
  });

  it('installs from a folder when no policy forbids it', async () => {
    const res = await handlers.get(IPC.Plugins.Install)!(_event, { folderPath: '/tmp/plug' });
    expect(res).toMatchObject({ ok: true });
    expect(host.installFromFolder).toHaveBeenCalled();
  });

  it('refuses a folder install under the policy', async () => {
    policy = { disablePluginInstall: true };
    const res = (await handlers.get(IPC.Plugins.Install)!(_event, {
      folderPath: '/tmp/plug',
    })) as { ok: boolean; error?: string };
    expect(res.ok, 'the policy was ignored and the plugin installed').toBe(false);
    expect(res.error).toMatch(/org policy/i);
    expect(host.installFromFolder, 'the installer ran anyway').not.toHaveBeenCalled();
  });

  it('refuses a zip path under the policy', async () => {
    policy = { disablePluginInstall: true };
    const res = (await handlers.get(IPC.Plugins.Install)!(_event, {
      zipPath: '/tmp/plug.zip',
    })) as { ok: boolean; error?: string };
    // The REASON matters: a fake host makes any zip install fail, so
    // `ok: false` alone would pass on a build that checks nothing.
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/org policy/i);
  });

  it('refuses in-memory zip data under the policy', async () => {
    // The shape the file input uses, so it is the one a user actually hits.
    policy = { disablePluginInstall: true };
    const res = (await handlers.get(IPC.Plugins.Install)!(_event, {
      zipData: new ArrayBuffer(8),
    })) as { ok: boolean; error?: string };
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/org policy/i);
  });

  it('answers as a refusal rather than throwing', () => {
    // This channel returns `{ok, error}` and the renderer renders `error`
    // inline. A throw would surface as an unwrapped IPC rejection instead of
    // the reason the policy gave.
    policy = { disablePluginInstall: true };
    return expect(
      handlers.get(IPC.Plugins.Install)!(_event, { folderPath: '/x' })
    ).resolves.toMatchObject({ ok: false });
  });

  it('still lists and uninstalls under the policy', () => {
    // The policy disables INSTALLATION. Removing what is already there is
    // how a user complies with it.
    policy = { disablePluginInstall: true };
    expect(handlers.has(IPC.Plugins.Uninstall)).toBe(true);
    expect(handlers.get(IPC.Plugins.List)!(_event)).toEqual([]);
  });

  it('works with no loader at all', async () => {
    // The CLI's plugin loader builds no org policy, and an absent loader must
    // mean "no policy" rather than "refuse everything".
    handlers.clear();
    vi.resetModules();
    const { registerPluginHandlers } = await import('./plugins');
    registerPluginHandlers(host as never, () => null);
    const res = await handlers.get(IPC.Plugins.Install)!(_event, { folderPath: '/tmp/plug' });
    expect(res).toMatchObject({ ok: true });
  });
});

/**
 * The wiring, and the button.
 *
 * Main is where the policy has to bite, because the renderer is one caller of
 * a channel. The disabled button is the other half: `useOrgLock` was written
 * to stop a control "moving and coming back with no explanation", and an
 * Install button that fails with a toast is exactly that.
 */
describe('the plugin-install lock reaches both ends', () => {
  const read = (rel: string): string =>
    stripComments(readFileSync(join(process.cwd(), 'src', ...rel.split('/')), 'utf-8'));

  it('main hands the plugin handlers the policy loader', () => {
    expect(read('main/index.ts')).toContain('registerPluginHandlers(pluginHost, () => mainWindow, orgPolicyLoader)');
  });

  it('the plugin manager asks for the lock', () => {
    const section = read('renderer/src/components/settings/PluginManagerSection.tsx');
    expect(section, 'PluginManagerSection never consults useOrgLock').toContain(
      "useOrgLock('pluginInstall')"
    );
  });

  it('the marketplace asks for the lock', () => {
    const browser = read('renderer/src/components/marketplace/MarketplaceBrowser.tsx');
    expect(browser, 'MarketplaceBrowser never consults useOrgLock').toContain(
      "useOrgLock('pluginInstall')"
    );
  });
});
