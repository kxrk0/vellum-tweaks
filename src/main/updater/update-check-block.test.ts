import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';

const userData = mkdtempSync(join(tmpdir(), 'vlm-update-check-'));
// `isPackaged` is true because the dev short-circuit sits BELOW the gate under
// test; with it false every case would pass for the wrong reason.
vi.mock('electron', () => ({
  app: { getPath: () => userDataForMock(), isPackaged: true },
  BrowserWindow: class {},
}));
// electron-updater pulls its own `electron` through CommonJS, out of reach of
// the mock above, and builds its AppUpdater the moment `autoUpdater` is
// touched. Stubbing it also turns the question into the useful one: not what
// status came back, but whether anything reached for the feed at all.
vi.mock('electron-updater', () => ({
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    allowPrerelease: false,
    logger: null,
    on: () => undefined,
    checkForUpdates: () => { probes += 1; return Promise.resolve(null); },
    downloadUpdate: () => Promise.resolve(),
    quitAndInstall: () => undefined,
  },
}));
// `vi.mock` is hoisted above both, so each is reached lazily.
let probes = 0;
function userDataForMock(): string {
  return userData;
}

import { AutoUpdaterService } from './auto-updater';
import { PrivacyManager } from '../privacy/privacy-manager';

/**
 * The switch that stops the updater asking the feed.
 *
 * It began as `blockTelemetry`, a toggle wired to nothing. Wiring it to the
 * updater (2026-09-21) kept its default — ON — so every v0.4.4 install that
 * never opened Privacy stopped checking for updates and said "Checks
 * blocked". It is `blockUpdateChecks` now, OFF by default, and a stored
 * `blockTelemetry` is not read back: it was a default nobody chose.
 *
 * `OrgPolicy.disableTelemetry` is the same gap one tier up: its own doc says
 * "Disable telemetry/auto-update", it produces a `telemetry` lock entry, and
 * `PrivacyManager.applyOrgPolicy` never looked at it.
 *
 * What is NOT the same thing: `appSettings.autoUpdate` drives
 * `autoUpdater.autoDownload`, so turning Auto-update off stops the DOWNLOAD
 * and leaves the probe running. The privacy toggle is the only control that
 * ever claimed to stop the probe.
 */

const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

afterAll(() => {
  rmSync(userData, { recursive: true, force: true });
});

describe('PrivacyManager.blocksUpdateChecks', () => {
  it('is off by default: an install checks for fixes unless someone said not to', () => {
    expect(new PrivacyManager().blocksUpdateChecks()).toBe(false);
  });

  it('does not read back the retired blockTelemetry an older build saved', async () => {
    // The v0.4.4 regression: that default reached privacy.json as `true`.
    writeFileSync(join(userData, 'privacy.json'), JSON.stringify({ localOnly: false, blockTelemetry: true }));
    const p = new PrivacyManager();
    await p.load();
    expect(p.blocksUpdateChecks()).toBe(false);
    expect(p.get()).not.toHaveProperty('blockTelemetry');
  });

  it('keeps a block the user did choose, across a restart', async () => {
    await new PrivacyManager().save({ blockUpdateChecks: true });
    const p = new PrivacyManager();
    await p.load();
    expect(p.blocksUpdateChecks()).toBe(true);
  });

  it('follows the user when no policy is loaded', async () => {
    const p = new PrivacyManager();
    await p.save({ blockUpdateChecks: false });
    expect(p.blocksUpdateChecks()).toBe(false);
    await p.save({ blockUpdateChecks: true });
    expect(p.blocksUpdateChecks()).toBe(true);
  });

  it('is forced on by an org policy that disables telemetry', async () => {
    const p = new PrivacyManager();
    await p.save({ blockUpdateChecks: false });
    p.applyOrgPolicy({ schemaVersion: '1', disableTelemetry: true });
    expect(p.blocksUpdateChecks()).toBe(true);
  });

  it('leaves the user alone for a policy that says nothing about it', async () => {
    // An override is a forcing, not a default: a policy about plugins must
    // not switch a privacy setting the user deliberately turned off.
    const p = new PrivacyManager();
    await p.save({ blockUpdateChecks: false });
    p.applyOrgPolicy({ schemaVersion: '1', disablePluginInstall: true });
    expect(p.blocksUpdateChecks()).toBe(false);
  });

  it('can only tighten — a policy never turns the block off', async () => {
    const p = new PrivacyManager();
    await p.save({ blockUpdateChecks: true });
    p.applyOrgPolicy({ schemaVersion: '1', disableTelemetry: false });
    expect(p.blocksUpdateChecks()).toBe(true);
  });
});

describe('AutoUpdaterService.checkNow', () => {
  /** Whether the call actually reached for the update feed. */
  const reachedTheFeed = async (svc: AutoUpdaterService): Promise<boolean> => {
    const before = probes;
    await svc.checkNow();
    return probes > before;
  };

  beforeEach(() => { probes = 0; });

  it('does not reach the feed when telemetry is blocked', async () => {
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => true);
    expect(await reachedTheFeed(svc)).toBe(false);
  });

  it('refuses the probe when telemetry is blocked', async () => {
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => true);
    expect((await svc.checkNow()).status).toBe('blocked');
  });

  it('says blocked rather than not-available', async () => {
    // "No updates available" for a check that never happened is the lie this
    // state exists to prevent — `/check-update` prints exactly that sentence
    // for every status it does not recognise.
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => true);
    expect((await svc.checkNow()).status).not.toBe('not-available');
  });

  it('leaves the state blocked for anybody reading it later', async () => {
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => true);
    await svc.checkNow();
    expect(svc.getState().status).toBe('blocked');
  });

  it('reaches the feed when the block is off', async () => {
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => false);
    expect(await reachedTheFeed(svc)).toBe(true);
  });

  it('reaches the feed for a host that passes no getter at all', async () => {
    // The parameter is optional, so an unwired host behaves exactly as before.
    const svc = new AutoUpdaterService();
    svc.init(() => null);
    expect(await reachedTheFeed(svc)).toBe(true);
  });

  it('reads the getter per call, not once at init', async () => {
    // A user flips the toggle mid-session; the next scheduled probe has to
    // see it without a restart — the same reason `autoDownload` is re-read.
    let blocked = false;
    const svc = new AutoUpdaterService();
    svc.init(() => null, () => blocked);
    expect(await reachedTheFeed(svc)).toBe(true);
    blocked = true;
    expect((await svc.checkNow()).status).toBe('blocked');
  });
});

/**
 * The four places the wiring can be lost.
 *
 * Every case above passes on a build where main never hands the getter over
 * and no surface says a check was blocked — which is the state the toggle
 * shipped in. Comments are stripped first, because the paragraph above each
 * call names the symbol a gate is looking for.
 */
describe('the block reaches the surfaces', () => {
  it('main hands the updater the privacy read', () => {
    const index = read('src', 'main', 'index.ts');
    const call = /updaterService\.init\(([^;]*?)\);/s.exec(index);
    expect(call, 'no updaterService.init call found').not.toBeNull();
    expect(call![1], 'the updater is initialised without the update-check block').toMatch(
      /blocksUpdateChecks/
    );
  });

  it('the Privacy row carries the org lock', () => {
    // `disableTelemetry` produces a `telemetry` lock and nothing rendered it,
    // so the switch sprang back with nothing said.
    const section = read(
      'src', 'renderer', 'src', 'components', 'settings', 'PrivacySection.tsx'
    );
    expect(section, 'PrivacySection never asks for the telemetry lock').toContain(
      "useOrgLock('telemetry')"
    );
  });

  it('/check-update names the blocked case', () => {
    const slashes = read('src', 'renderer', 'src', 'lib', 'slash-commands.ts');
    const handler = /id: 'check-update'[\s\S]*?\n};/.exec(slashes);
    expect(handler, 'no check-update command found').not.toBeNull();
    // Matching the word alone is not a gate: the toast text carries it, so
    // the status comparison can be renamed away with the message left behind.
    expect(handler![0], '/check-update still reports a blocked check as "no updates"').toMatch(
      /status === 'blocked'/
    );
  });

  it('Settings → General names it too', () => {
    const general = read(
      'src', 'renderer', 'src', 'components', 'settings', 'GeneralSection.tsx'
    );
    expect(general, 'the update status label has no blocked branch').toContain("'blocked'");
  });
});
