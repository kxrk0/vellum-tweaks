import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

import { globMatch } from './loader';

describe('globMatch — `**/` spans zero or more segments', () => {
  it('matches a DIRECT child (the zero-segment case — the regression)', () => {
    // `src/api/**/*.ts` must match `src/api/handler.ts`, not only nested files.
    expect(globMatch('src/api/**/*.ts', 'src/api/handler.ts')).toBe(true);
  });

  it('matches nested children too', () => {
    expect(globMatch('src/api/**/*.ts', 'src/api/v1/users.ts')).toBe(true);
    expect(globMatch('src/api/**/*.ts', 'src/api/v1/admin/users.ts')).toBe(true);
  });

  it('does not match outside the prefix', () => {
    expect(globMatch('src/api/**/*.ts', 'src/web/handler.ts')).toBe(false);
    expect(globMatch('src/api/**/*.ts', 'src/api/handler.tsx')).toBe(false);
  });

  it('leading `**/` matches at any depth including top level', () => {
    expect(globMatch('**/*.ts', 'foo.ts')).toBe(true);
    expect(globMatch('**/*.ts', 'a/foo.ts')).toBe(true);
    expect(globMatch('**/*.ts', 'a/b/foo.ts')).toBe(true);
  });

  it('`a/**/b` matches the zero-directory middle', () => {
    expect(globMatch('a/**/b', 'a/b')).toBe(true);
    expect(globMatch('a/**/b', 'a/x/b')).toBe(true);
    expect(globMatch('a/**/b', 'a/x/y/b')).toBe(true);
  });

  it('a trailing bare `**` matches everything under the prefix', () => {
    expect(globMatch('src/**', 'src/a')).toBe(true);
    expect(globMatch('src/**', 'src/a/b/c')).toBe(true);
    expect(globMatch('src/**', 'lib/a')).toBe(false);
  });
});

describe('globMatch — single `*` / `?` do not cross a slash', () => {
  it('`*` matches within one segment only', () => {
    expect(globMatch('src/*.ts', 'src/index.ts')).toBe(true);
    expect(globMatch('src/*.ts', 'src/sub/index.ts')).toBe(false);
  });

  it('`?` matches exactly one non-slash char', () => {
    expect(globMatch('file?.ts', 'file1.ts')).toBe(true);
    expect(globMatch('file?.ts', 'file12.ts')).toBe(false);
    expect(globMatch('file?.ts', 'file/.ts')).toBe(false);
  });

  it('escapes regex metacharacters in the literal parts', () => {
    expect(globMatch('src/a.b.ts', 'src/a.b.ts')).toBe(true);
    expect(globMatch('src/a.b.ts', 'src/axbxts')).toBe(false);
  });

  it('normalises backslash paths to forward slashes', () => {
    expect(globMatch('src/**/*.ts', 'src\\api\\handler.ts')).toBe(true);
  });
});
