import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { canonicalRoot } from './canonical-root';
import { workspaceIdFromPath } from '../persistence/chat-store';

/**
 * One folder, two identities.
 *
 * `setRoot` stored whatever string it was handed, and everything that KEYS on
 * the workspace takes that string: `ToolMetricsStore`'s three maps use
 * `workspace.getRoot()` directly, and `workspaceIdFromPath` hashes it for the
 * chat list, the memory directory, the vector index and background tasks. On
 * Windows the same folder arrives spelled two ways — a POSIX shell rewrites
 * `--workspace` into `C:/Users/…` while `process.cwd()` and Electron's folder
 * dialog give `C:\Users\…` — so the same project accumulates two of
 * everything, and each session sees only the half its shell produced.
 *
 * Measured on this machine (2026-09-22), in the shipped files:
 *
 *   tool-metrics.json  C:/Users/oguz/Desktop/vellum-tweaks
 *                      C:\Users\oguz\Desktop\vellum-tweaks   <- both present
 *   workspaceIdFromPath  1b58653342e2  vs  ccb2848977c6
 *
 * `resolvePath` had already met this and solved it locally: it does
 * `path.resolve(this.currentRoot)` for its own comparison and case-folds on
 * Windows, with a comment saying `c:\work` and `C:\Work` are one directory
 * there and two on Linux. What was missing is the same answer for the
 * IDENTITY every other subsystem is keyed on.
 */

const MAIN = path.resolve(__dirname, '..');
const read = (rel: string): string =>
  stripComments(fs.readFileSync(path.join(MAIN, rel), 'utf8'));

describe('canonicalRoot on Windows', () => {
  // The platform is a PARAMETER and both arms are exercised here, because
  // `systemPrefixes()` branched on `process.platform` inside itself and its
  // four Windows entries never once ran on the Linux boxes CI uses.
  const win = (p: string): string => canonicalRoot(p, true);

  it('gives one answer for the two spellings a Windows machine produces', () => {
    expect(win('C:/Users/oguz/Desktop/vellum-tweaks')).toBe(
      win('C:\\Users\\oguz\\Desktop\\vellum-tweaks')
    );
  });

  it('folds the drive letter, which is one directory there', () => {
    expect(win('c:/Work/app')).toBe(win('C:\\Work\\app'));
    expect(win('c:/Work/app')).toMatch(/^C:/);
  });

  it('drops a trailing separator and collapses .. segments', () => {
    expect(win('C:\\Work\\app\\')).toBe(win('C:\\Work\\app'));
    expect(win('C:\\Work\\lib\\..\\app')).toBe(win('C:\\Work\\app'));
  });

  it('leaves a UNC path alone rather than inventing a drive', () => {
    expect(win('\\\\server\\share\\app')).toBe('\\\\server\\share\\app');
  });
});

describe('canonicalRoot on POSIX', () => {
  const posix = (p: string): string => canonicalRoot(p, false);

  it('collapses .. and a trailing slash', () => {
    expect(posix('/home/a/lib/../app/')).toBe('/home/a/app');
  });

  it('does NOT fold case, because two names there are two directories', () => {
    expect(posix('/home/App')).not.toBe(posix('/home/app'));
  });

  it('never turns a separator into a backslash', () => {
    expect(posix('/home/a/app')).not.toContain('\\');
  });
});

describe('the identity every subsystem keys on', () => {
  it('is one id for one folder, however the shell spelled it', () => {
    // The live defect: these two hashed to 1b58653342e2 and ccb2848977c6,
    // and `listChats(workspaceId)` filters on exactly this.
    expect(workspaceIdFromPath('C:/Users/oguz/Desktop/vellum-tweaks', true)).toBe(
      workspaceIdFromPath('C:\\Users\\oguz\\Desktop\\vellum-tweaks', true)
    );
  });

  it('still separates two genuinely different folders', () => {
    expect(workspaceIdFromPath('C:/Work/a')).not.toBe(workspaceIdFromPath('C:/Work/b'));
  });
});

describe('the chokepoint applies it', () => {
  it('setRoot canonicalises, so no downstream key has to', () => {
    // Asserted at `setRoot` and not at each of the dozen readers: its own
    // comment already calls the root "the one fact every subsystem downstream
    // trusts", and a rule applied at twelve call sites is a rule eleven of
    // them will keep.
    const src = read('workspace/service.ts');
    expect(src).toMatch(/canonicalRoot\(/);
    const at = src.indexOf('setRoot(absolutePath: string): boolean {');
    expect(at, 'setRoot moved — re-anchor this gate').toBeGreaterThan(0);
    expect(src.slice(at, at + 1200)).toMatch(/canonicalRoot\(/);
  });
});
