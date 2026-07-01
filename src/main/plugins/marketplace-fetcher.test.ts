import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vellum-mp-test' },
  net: {}
}));

import { safeArtifactBase } from './marketplace-fetcher';

describe('safeArtifactBase — registry version/id cannot become a path', () => {
  it('passes a normal id+semver through unchanged', () => {
    expect(safeArtifactBase('vellum-example', '1.2.3')).toBe('vellum-example-1.2.3');
    expect(safeArtifactBase('my-plugin', '0.1.0-beta.2')).toBe('my-plugin-0.1.0-beta.2');
  });

  it('strips path separators from a hostile version', () => {
    const base = safeArtifactBase('ok', '../../../../etc');
    expect(base).not.toContain('/');
    expect(base).not.toContain('\\');
  });

  it('the resulting temp path stays inside plugins-tmp even for a traversing version', () => {
    const tmpDir = '/tmp/vellum-mp-test/plugins-tmp';
    const dest = path.join(tmpDir, `${safeArtifactBase('ok', '../../../../escape')}.tar.gz`);
    // A bare `${id}-${version}` of "ok-../../../../escape" would resolve OUT of
    // tmpDir; the sanitized single segment keeps it inside.
    expect(dest.startsWith(path.join(tmpDir) + path.sep)).toBe(true);
    expect(path.dirname(dest)).toBe(path.join(tmpDir));
  });

  it('neutralises a backslash (Windows) separator too', () => {
    const base = safeArtifactBase('ok', '..\\..\\win');
    expect(base).not.toContain('\\');
    expect(base).not.toContain('/');
  });

  it('never yields a bare `..` segment (always wrapped by id- and content)', () => {
    expect(safeArtifactBase('..', '..')).toBe('..-..'); // a single odd filename, not traversal
  });
});
