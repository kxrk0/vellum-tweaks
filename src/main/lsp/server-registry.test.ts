import { describe, it, expect, vi } from 'vitest';

// Force every binary probe to "not found" so resolveBinary returns null and we
// exercise the missing-server / tombstone path without spawning anything.
vi.mock('node:child_process', () => ({
  execSync: () => {
    throw new Error('ENOENT');
  },
  spawn: () => {
    throw new Error('server-registry test must not spawn an LSP server');
  }
}));

import { ServerRegistry } from './server-registry';

describe('ServerRegistry.languageIdForFile', () => {
  it('maps known extensions to language ids and null otherwise', () => {
    const reg = new ServerRegistry();
    expect(reg.languageIdForFile('/x/f.py')).toBe('python');
    expect(reg.languageIdForFile('/x/f.rs')).toBe('rust');
    expect(reg.languageIdForFile('/x/F.GO')).toBe('go'); // case-insensitive ext
    expect(reg.languageIdForFile('/x/readme.txt')).toBeNull();
  });
});

describe('ServerRegistry.clientForFile — missing-server hint is emitted once', () => {
  it('does not re-fire the install banner on every file open of the same language', async () => {
    const reg = new ServerRegistry();
    reg.setWorkspace('/ws');
    const hints: Array<{ extension: string }> = [];
    reg.onMissingServer((h) => hints.push(h));

    // Two .py opens (binary absent) — the tombstone must suppress the 2nd hint.
    expect(await reg.clientForFile('/ws/a.py')).toBeNull();
    expect(await reg.clientForFile('/ws/b.py')).toBeNull();

    expect(hints).toHaveLength(1);
    expect(hints[0]?.extension).toBe('.py');
  });

  it('returns null for an unregistered extension without emitting a hint', async () => {
    const reg = new ServerRegistry();
    reg.setWorkspace('/ws');
    const hints: unknown[] = [];
    reg.onMissingServer((h) => hints.push(h));
    expect(await reg.clientForFile('/ws/note.md')).toBeNull();
    expect(hints).toHaveLength(0);
  });
});
