import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { classifyWriteTarget, isForbiddenWrite } from './write-scope';

const win = process.platform === 'win32';
const HOME = win ? path.join('C:', 'Users', 'dev') : '/home/dev';
const ROOT = win ? path.join('C:', 'work', 'repo') : '/work/repo';
const SCRATCH = win ? path.join('C:', 'appdata', 'vellum', 'scratch') : '/appdata/vellum/scratch';

describe('isForbiddenWrite', () => {
  it('refuses system locations', () => {
    const sys = win
      ? path.join(process.env['SystemDrive'] ?? 'C:', 'Windows', 'System32', 'x.dll')
      : '/etc/hosts';
    expect(isForbiddenWrite(sys, HOME)).toBe(true);
  });

  it('refuses credential stores under the home directory', () => {
    expect(isForbiddenWrite(path.join(HOME, '.ssh', 'id_rsa'), HOME)).toBe(true);
    expect(isForbiddenWrite(path.join(HOME, '.aws', 'credentials'), HOME)).toBe(true);
  });

  it('refuses a bare filesystem root', () => {
    expect(isForbiddenWrite(path.parse(path.resolve(HOME)).root, HOME)).toBe(true);
  });

  it('allows ordinary user folders', () => {
    expect(isForbiddenWrite(path.join(HOME, 'Desktop', 'snake.html'), HOME)).toBe(false);
    expect(isForbiddenWrite(path.join(ROOT, 'src', 'a.ts'), HOME)).toBe(false);
  });
});

describe('classifyWriteTarget', () => {
  it('keeps in-root writes on the normal path', () => {
    const t = classifyWriteTarget(path.join('src', 'a.ts'), ROOT, SCRATCH, HOME);
    expect(t.scope).toBe('inside');
    expect(t.abs).toBe(path.resolve(ROOT, 'src', 'a.ts'));
  });

  it('sends relative writes to scratch when no folder is bound', () => {
    // The reported failure: with no workspace the agent could save nothing and
    // told the user to paste the file by hand.
    const t = classifyWriteTarget('snake.html', null, SCRATCH, HOME);
    expect(t.scope).toBe('scratch');
    expect(t.abs).toBe(path.resolve(SCRATCH, 'snake.html'));
  });

  it('marks an absolute path beyond the root as outside', () => {
    const desktop = path.join(HOME, 'Desktop', 'snake.html');
    expect(classifyWriteTarget(desktop, ROOT, SCRATCH, HOME).scope).toBe('outside');
  });

  it('treats an absolute path inside the root as inside', () => {
    expect(classifyWriteTarget(path.join(ROOT, 'a.ts'), ROOT, SCRATCH, HOME).scope).toBe('inside');
  });

  it('treats a climbing relative path as outside, not as inside', () => {
    expect(classifyWriteTarget('../../elsewhere/a.ts', ROOT, SCRATCH, HOME).scope).toBe('outside');
  });

  it('throws for forbidden targets with a reason the model can act on', () => {
    const sys = win
      ? path.join(process.env['SystemDrive'] ?? 'C:', 'Windows', 'evil.dll')
      : '/etc/evil.conf';
    expect(() => classifyWriteTarget(sys, ROOT, SCRATCH, HOME)).toThrow(/system or credential/);
  });

  it('rejects an empty path', () => {
    expect(() => classifyWriteTarget('   ', ROOT, SCRATCH, HOME)).toThrow();
  });
});
