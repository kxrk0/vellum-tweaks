import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { startAutoIndex } from './auto-index';
import type { WorkspaceSettings } from '@shared/types';

/**
 * `.vellum/settings.json` vouched for six keys and read none of them.
 *
 * `WorkspaceSettingsLoader.KNOWN_KEYS` is the file's only feedback: a key not
 * on it gets `Unknown key "…" — ignoring`. All ten were on it, and six —
 * `providerKeyOverrides`, `disallowMcp`, `hooksDir`, `skillsDir`,
 * `disableIndexing`, `allowedTools` — were named nowhere else in `src/main`
 * once comments are stripped. So a user who wrote one got silence from the
 * loader, which reads as acceptance, and nothing behind it.
 *
 * Five are gone rather than built, because each duplicates something that
 * exists: per-tool permission is `.vellum/permissions.json` (two tiers, deny
 * outranks allow) and the org policy's `disabledTools`; an MCP server is
 * turned off per server in the connections panel or by `isMcpDisabled`; and
 * the set of providers holding a workspace key is
 * `SecretStore.listWorkspaceScopedProviders`, which is where the key actually
 * lives — the settings copy was WRITTEN by the Settings panel and read by
 * nobody, including the row beside it, which asks `secrets.listWorkspaceKeys`.
 * `disallowMcp`'s own comment called itself a security gate, which it could
 * not be: it sits in the same repository as the `.vellum/mcp.json` it would
 * guard, so anything that can write one can write the other.
 *
 * `disableIndexing` is the one with a cost behind it, stated in
 * `runFullReindex`'s own words: a full pass with a paid embedder is "the
 * whole repository through the API each launch — ~2M tokens here". It runs on
 * boot and on every workspace change.
 */

const deps = (settings: WorkspaceSettings) => {
  const calls: string[] = [];
  return {
    calls,
    loadSettings: async (): Promise<WorkspaceSettings> => settings,
    reindex: (): void => void calls.push('reindex'),
    log: (m: string): void => void calls.push(m),
  };
};

describe('startAutoIndex', () => {
  it('indexes a workspace that said nothing', async () => {
    const d = deps({});
    await startAutoIndex(d, '/repo');
    expect(d.calls).toEqual(['reindex']);
  });

  it('skips the workspace that asked to be left alone', async () => {
    const d = deps({ disableIndexing: true });
    await startAutoIndex(d, '/repo');
    expect(d.calls.some((c) => c === 'reindex')).toBe(false);
  });

  it('says why in the log rather than going quiet', async () => {
    // An index that never starts and never says so is indistinguishable from
    // one that is broken.
    const d = deps({ disableIndexing: true });
    await startAutoIndex(d, '/repo');
    expect(d.calls.join(' ')).toContain('/repo');
    expect(d.calls.join(' ')).toContain('disableIndexing');
  });

  it('indexes when the settings file cannot be read', async () => {
    // A throw is not a request to stop. The loader answers `{}` for a missing
    // file, so reaching here at all means something unexpected.
    const calls: string[] = [];
    await startAutoIndex(
      {
        loadSettings: () => Promise.reject(new Error('EACCES')),
        reindex: () => void calls.push('reindex'),
      },
      '/repo'
    );
    expect(calls).toEqual(['reindex']);
  });

  it('treats a false as the default rather than as a refusal', async () => {
    const d = deps({ disableIndexing: false });
    await startAutoIndex(d, '/repo');
    expect(d.calls).toEqual(['reindex']);
  });
});

/**
 * The wiring, which the pure function above says nothing about.
 */
describe('the setting reaches the starts it is for', () => {
  const read = (...p: string[]): string =>
    stripComments(readFileSync(join(process.cwd(), ...p), 'utf-8')).split('\r\n').join('\n');

  it('both automatic starts go through it', () => {
    const boot = read('src', 'main', 'index.ts');
    expect(boot, 'main/index.ts never calls startAutoIndex').toContain('startAutoIndex(');

    // The property, not the spelling: the pipeline is started from exactly
    // one place in this file, and that place is the one that read the
    // setting. Counting `startAutoIndex(` instead would fail the shape that
    // is actually wanted — one reader, two callers through it.
    const starts = boot.match(/indexPipeline\.runFullReindex\([^)]*\)/g) ?? [];
    expect(starts.length, 'the boot file starts the index from more than one place').toBe(1);

    const gate = /startAutoIndex\(\s*\{[\s\S]*?\}\s*,/.exec(boot);
    expect(gate, 'startAutoIndex is not handed a deps literal').not.toBeNull();
    expect(
      gate![0],
      'the one start is not the one reached through the setting'
    ).toContain('indexPipeline.runFullReindex({ automatic: true })');

    // And both automatic paths reach it. The workspace-change callback is
    // where a switch lands; the `openRoot` branch is boot.
    const onChange = /onWorkspaceChanged = \(root: string\): void => \{([\s\S]*?)\n {4}\};/.exec(boot);
    expect(onChange, 'onWorkspaceChanged is no longer a block this can read').not.toBeNull();
    expect(onChange![1], 'a workspace switch no longer starts the index').toMatch(/autoIndex\(/);

    const onBoot = /if \(openRoot\) \{([\s\S]*?)\n {4}\}/.exec(boot);
    expect(onBoot, 'the boot branch is no longer a block this can read').not.toBeNull();
    expect(onBoot![1], 'boot no longer starts the index').toMatch(/autoIndex\(/);
  });

  it('a reindex the user asked for is NOT gated', () => {
    // The Index panel's button and the embedder change. Gating these would
    // leave the setting with no way back except editing the file.
    const handlers = read('src', 'main', 'ipc', 'index.ts');
    expect(handlers).toContain('pipeline.runFullReindex()');
    expect(handlers, 'a requested reindex was put behind the setting').not.toContain(
      'startAutoIndex'
    );
  });

  it('every key the loader vouches for is read somewhere in main', () => {
    // The loader's KNOWN_KEYS is its only feedback — a key on the list gets
    // no warning — so a key nobody reads is an accepted setting that does
    // nothing. This is the state four of them were in.
    const file = read('src', 'main', 'settings', 'workspace-settings.ts');
    const block = /KNOWN_KEYS[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/.exec(file);
    expect(block, 'KNOWN_KEYS is no longer a literal set this can read').not.toBeNull();
    const keys = [...block![1]!.matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(3);

    const main = readMainSources();
    const unread = keys.filter((k) => !main.includes(k));
    expect(
      unread,
      `.vellum/settings.json accepts these and nothing in main reads them:\n${unread.join('\n')}`
    ).toEqual([]);
  });
});

/** Every non-test source under `src/main`, comments stripped, except the loader. */
function readMainSources(): string {
  const { readdirSync } = require('node:fs') as typeof import('node:fs');
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts') && !e.name.includes('.test.') && e.name !== 'workspace-settings.ts')
        out.push(stripComments(readFileSync(p, 'utf-8')));
    }
  };
  walk(join(process.cwd(), 'src', 'main'));
  return out.join('\n');
}
