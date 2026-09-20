import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';

/** Where the mocked Electron says userData lives, swapped per test. */
const userData = { dir: os.tmpdir() };
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }));

const { saveAppSettings } = await import('./app-settings');
const { setConfigHooks } = await import('./config-change');

/**
 * The writer itself, driven for real.
 *
 * `config-change.test.ts` asks the fold what counts as a change; this asks
 * whether the one function that writes the settings file actually says so.
 * Those are different questions, and the gap between them is exactly where
 * every wiring bug in this codebase has lived: a correct decision nobody
 * called.
 */
describe('saveAppSettings announces', () => {
  beforeEach(async () => {
    userData.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-settings-'));
  });

  afterEach(async () => {
    setConfigHooks(null);
    await fs.rm(userData.dir, { recursive: true, force: true }).catch(() => undefined);
  });

  it('fires ConfigChange for a setting the user changed', async () => {
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    saveAppSettings({ autoUpdate: false });
    await Promise.resolve();
    expect(fire).toHaveBeenCalledTimes(1);
    expect(fire.mock.calls[0]![0]).toBe('ConfigChange');
    expect(fire.mock.calls[0]![1]).toMatchObject({ changed: { autoUpdate: false } });
  });

  it('stays quiet while the session moves around', async () => {
    // A chat switch and a folder change both write this file. They are the
    // reason the fold exists.
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    saveAppSettings({ lastActiveChatId: 'chat_1' });
    saveAppSettings({ lastWorkspace: 'C:/work/beta' });
    saveAppSettings({ lastProvider: 'openai', lastModel: 'gpt-4o' });
    await Promise.resolve();
    expect(fire).not.toHaveBeenCalled();
  });

  it('stays quiet when the same value is written back', async () => {
    saveAppSettings({ autoUpdate: false });
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    saveAppSettings({ autoUpdate: false });
    await Promise.resolve();
    expect(fire).not.toHaveBeenCalled();
  });

  it('stays quiet when the write itself failed', async () => {
    // Nothing reached the disk, so nothing changed. Announcing here
    // would hand a user's automation a change that does not exist — and
    // the writer swallows the error, so the hook would be the only
    // thing claiming anything happened. A real failure, not a mock: the
    // settings path is a DIRECTORY, so writeFileSync throws EISDIR.
    await fs.mkdir(join(userData.dir, 'app-settings.json'), { recursive: true });
    const fire = vi.fn(async () => null);
    setConfigHooks({ fire });
    expect(() => saveAppSettings({ autoUpdate: false })).not.toThrow();
    await Promise.resolve();
    expect(fire).not.toHaveBeenCalled();
  });

  it('still writes the file with no manager attached', () => {
    saveAppSettings({ apiServerPort: 4123 });
    const onDisk = JSON.parse(
      readFileSync(join(userData.dir, 'app-settings.json'), 'utf-8')
    ) as Record<string, unknown>;
    expect(onDisk['apiServerPort']).toBe(4123);
  });
});

/**
 * The two places the wiring can be lost.
 *
 * `setConfigHooks` is a module-level registration, so a boot that forgets it
 * leaves a writer that announces nothing, with no error to show for it —
 * the same shape as an unattached `ClaudeMdLoader`.
 */
describe('ConfigChange is wired', () => {
  const read = (rel: string): string =>
    stripComments(readFileSync(join(process.cwd(), 'src', ...rel.split('/')), 'utf-8'));

  it('the writer announces after the write lands', () => {
    const src = read('main/settings/app-settings.ts');
    expect(src, 'saveAppSettings no longer announces').toContain('announceConfigChange(current, next)');
    // Below the write, not above it: a write that threw changed nothing.
    const write = src.indexOf('fs.writeFileSync(settingsPath()');
    expect(src.indexOf('announceConfigChange(current, next)')).toBeGreaterThan(write);
  });

  it('boot hands the settings writer its hook manager', () => {
    expect(read('main/index.ts'), 'main/index.ts never calls setConfigHooks').toContain(
      'setConfigHooks(hookManager)'
    );
  });
});
