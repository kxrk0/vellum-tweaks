import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  parseDocsMentions,
  stripDocsMentions,
  isSafePackageName,
  loadPackageDoc,
  renderPackageDoc,
  listDependencies,
  MAX_DOC_CHARS
} from './package-docs';

describe('parseDocsMentions', () => {
  it('reads one or more package names in order, deduplicated', () => {
    expect(parseDocsMentions('use @docs zustand and @docs react here')).toEqual(['zustand', 'react']);
    expect(parseDocsMentions('@docs react @docs react')).toEqual(['react']);
  });

  it('handles scoped packages and trailing punctuation', () => {
    expect(parseDocsMentions('@docs @anthropic-ai/sdk, please')).toEqual(['@anthropic-ai/sdk']);
  });

  it('ignores a bare token with no package', () => {
    expect(parseDocsMentions('@docs')).toEqual([]);
    expect(parseDocsMentions('read the docs')).toEqual([]);
  });

  it('strips the tokens from the visible text', () => {
    expect(stripDocsMentions('check @docs react for hooks')).toBe('check for hooks');
  });
});

describe('isSafePackageName', () => {
  it('accepts real names and rejects path escapes', () => {
    expect(isSafePackageName('react')).toBe(true);
    expect(isSafePackageName('@scope/pkg')).toBe(true);
    expect(isSafePackageName('../../etc/passwd')).toBe(false);
    expect(isSafePackageName('..')).toBe(false);
    expect(isSafePackageName('a/../../b')).toBe(false);
    expect(isSafePackageName('')).toBe(false);
  });
});

describe('loadPackageDoc', () => {
  let root: string;

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-docs-'));
    const pkgDir = path.join(root, 'node_modules', 'demo-lib');
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'demo-lib', version: '2.1.0', homepage: 'https://example.test' })
    );
    await fs.writeFile(path.join(pkgDir, 'README.md'), '# demo-lib\n\ndemo(): void');
    // Installed but undocumented.
    const bare = path.join(root, 'node_modules', 'bare-lib');
    await fs.mkdir(bare, { recursive: true });
    await fs.writeFile(path.join(bare, 'package.json'), JSON.stringify({ name: 'bare-lib', version: '1.0.0' }));
    // Huge readme — must clip.
    const big = path.join(root, 'node_modules', 'big-lib');
    await fs.mkdir(big, { recursive: true });
    await fs.writeFile(path.join(big, 'package.json'), JSON.stringify({ name: 'big-lib', version: '3.0.0' }));
    await fs.writeFile(path.join(big, 'README.md'), 'x'.repeat(MAX_DOC_CHARS + 5000));
    await fs.writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: { 'demo-lib': '^2.0.0' }, devDependencies: { vitest: '^4' } })
    );
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('reads the README of the installed version', async () => {
    const doc = await loadPackageDoc(root, 'demo-lib');
    expect(doc).toMatchObject({ name: 'demo-lib', version: '2.1.0', truncated: false });
    expect(doc!.doc).toContain('demo(): void');
  });

  it('clips a huge README and flags it', async () => {
    const doc = await loadPackageDoc(root, 'big-lib');
    expect(doc!.truncated).toBe(true);
    expect(doc!.doc!.length).toBe(MAX_DOC_CHARS);
    expect(renderPackageDoc('big-lib', doc)).toContain('clipped');
  });

  it('reports an installed package that ships no README', async () => {
    const doc = await loadPackageDoc(root, 'bare-lib');
    expect(doc!.doc).toBeUndefined();
    expect(renderPackageDoc('bare-lib', doc)).toContain('no README');
  });

  it('returns null for a package that is not installed', async () => {
    expect(await loadPackageDoc(root, 'never-installed')).toBeNull();
    expect(renderPackageDoc('never-installed', null)).toContain('do not guess');
  });

  it('refuses to climb out of node_modules', async () => {
    expect(await loadPackageDoc(root, '../../../etc')).toBeNull();
  });
});

describe('listDependencies', () => {
  it('merges every dependency field, sorted', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-deps-'));
    await fs.writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: { zod: '^3' }, devDependencies: { vitest: '^4' }, peerDependencies: { react: '^19' } })
    );
    expect(await listDependencies(root)).toEqual(['react', 'vitest', 'zod']);
    await fs.rm(root, { recursive: true, force: true });
  });

  it('degrades to an empty list without a package.json', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-nodeps-'));
    expect(await listDependencies(root)).toEqual([]);
    await fs.rm(root, { recursive: true, force: true });
  });
});
