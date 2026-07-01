import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-vsix-test' } }));

import { isSafeNameComponent, validateManifest } from './vsix-loader';

describe('isSafeNameComponent — install-dir path-traversal gate', () => {
  it('accepts real publisher/name components', () => {
    for (const s of ['ms-python', 'python', 'vscode-eslint', 'dbaeumer', 'a.b', 'A1_b-c']) {
      expect(isSafeNameComponent(s)).toBe(true);
    }
  });

  it('rejects path separators, traversal, and junk', () => {
    for (const s of ['../x', '..\\x', 'a/b', 'a\\b', '..', 'a..b', '', 'with space', 'tab\t']) {
      expect(isSafeNameComponent(s)).toBe(false);
    }
  });
});

describe('validateManifest — rejects a traversing name/publisher', () => {
  const base = { version: '1.0.0', contributes: { themes: [{ label: 't', path: './t.json' }] } };

  it('rejects a name that would traverse out of the extensions dir', () => {
    const r = validateManifest({ ...base, publisher: 'pub', name: '../../../../evil' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/unsafe path/i);
  });

  it('rejects a publisher with a slash', () => {
    const r = validateManifest({ ...base, publisher: 'a/b', name: 'theme' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/unsafe path/i);
  });

  it('accepts a valid data-only manifest', () => {
    const r = validateManifest({ ...base, publisher: 'acme', name: 'midnight-theme' });
    expect(r.ok).toBe(true);
  });

  it('still rejects a missing name (existing behaviour preserved)', () => {
    const r = validateManifest({ ...base, publisher: 'acme' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/name/i);
  });

  it('still rejects a manifest that contributes nothing', () => {
    const r = validateManifest({ version: '1', publisher: 'acme', name: 'empty' });
    expect(r.ok).toBe(false);
  });
});
