import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { fromShellPath, classifyWriteTarget, isForbiddenWrite } from './write-scope';

const win = process.platform === 'win32';
/** A literal backslash, so the Windows cases read the same on any host. */
const SEP = String.fromCharCode(92);
const HOME = win ? path.join('C:', 'Users', 'dev') : '/home/dev';
const ROOT = win ? path.join('C:', 'work', 'repo') : '/work/repo';
const SCRATCH = win ? path.join('C:', 'appdata', 'vellum', 'scratch') : '/appdata/vellum/scratch';

/**
 * The refusal list, checked on ANY machine.
 *
 * `systemPrefixes()` branched on `process.platform` internally, so on the
 * Linux boxes every CI job runs on, the four Windows prefixes — Windows,
 * Program Files, Program Files (x86), ProgramData — were never exercised at
 * all, and the tests above hide it behind a ternary that checks `/etc/hosts`
 * instead. Tightening that list, or dropping a line from it, was green all
 * the way through.
 *
 * That is the argument `fromShellPath` already makes in its own doc, about
 * its own early return, in this same file — "a function that early-returns
 * off win32 cannot be exercised there at all, so the three tests covering
 * this were skipped on every push". It stopped one level short of the
 * function that decides whether a write may land on a credential store.
 */
describe('the system refusal list, from any platform', () => {
  const WINHOME = 'C:' + SEP + 'Users' + SEP + 'dev';

  it('refuses each Windows system prefix', () => {
    for (const dir of ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData']) {
      const target = 'C:' + SEP + dir + SEP + 'x.dll';
      expect(isForbiddenWrite(target, WINHOME, 'win32'), target).toBe(true);
    }
  });

  it('refuses each POSIX system prefix', () => {
    for (const dir of ['/etc', '/usr', '/bin', '/sbin', '/boot', '/dev', '/proc', '/sys']) {
      expect(isForbiddenWrite(`${dir}/x`, '/home/dev', 'linux'), dir).toBe(true);
    }
  });

  it('allows an ordinary Windows user folder', () => {
    expect(isForbiddenWrite(WINHOME + SEP + 'Desktop' + SEP + 'snake.html', WINHOME, 'win32')).toBe(
      false
    );
  });

  it('refuses a Windows credential store', () => {
    expect(isForbiddenWrite(WINHOME + SEP + '.ssh' + SEP + 'id_rsa', WINHOME, 'win32')).toBe(true);
    expect(isForbiddenWrite(WINHOME + SEP + '.config/gh' + SEP + 'h', WINHOME, 'win32')).toBe(true);
  });

  it('refuses a bare Windows drive root', () => {
    expect(isForbiddenWrite('C:' + SEP, WINHOME, 'win32')).toBe(true);
  });

  it('folds case on Windows and not on Linux', () => {
    // Two spellings are one directory there and two here — the reason
    // `isUnder` takes the platform at all.
    expect(isForbiddenWrite('c:' + SEP + 'wInDoWs' + SEP + 'x.dll', WINHOME, 'win32')).toBe(true);
    expect(isForbiddenWrite('/ETC/hosts', '/home/dev', 'linux')).toBe(false);
  });
});

/**
 * The classifier that stands on it, same treatment.
 */
describe('classifyWriteTarget, from any platform', () => {
  const WINHOME = 'C:' + SEP + 'Users' + SEP + 'dev';
  const WINROOT = 'C:' + SEP + 'work' + SEP + 'repo';
  const WINSCRATCH = 'C:' + SEP + 'appdata' + SEP + 'vellum';

  it('reads the MSYS spelling as a path inside the root', () => {
    const t = classifyWriteTarget('/c/work/repo/src/a.ts', WINROOT, WINSCRATCH, WINHOME, 'win32');
    expect(t.scope).toBe('inside');
    expect(t.abs).toBe(WINROOT + SEP + 'src' + SEP + 'a.ts');
  });

  it('reads the WSL spelling the same way', () => {
    const t = classifyWriteTarget('/mnt/c/work/repo/a.ts', WINROOT, WINSCRATCH, WINHOME, 'win32');
    expect(t.scope).toBe('inside');
  });

  it('still refuses a system location written the shell way', () => {
    expect(() =>
      classifyWriteTarget('/c/Windows/evil.dll', WINROOT, WINSCRATCH, WINHOME, 'win32')
    ).toThrow(/system or credential/);
  });

  it('leaves a POSIX path alone when the platform is POSIX', () => {
    const t = classifyWriteTarget('/work/repo/a.ts', '/work/repo', '/scratch', '/home/dev', 'linux');
    expect(t.scope).toBe('inside');
  });

  it('does NOT translate a shell spelling when the platform is POSIX', () => {
    // The direction that proves the platform is threaded rather than
    // defaulted: on Linux `/c/work` is a real directory called `c`, not
    // drive C. A mutant that dropped the argument survived on a Windows
    // developer machine precisely because the default agreed with it there.
    const t = classifyWriteTarget('/c/work/a.ts', '/c/work', '/scratch', '/home/dev', 'linux');
    expect(t.abs).toBe('/c/work/a.ts');
    expect(t.scope).toBe('inside');
  });
});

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

/**
 * These used to be `it.skip` on anything but Windows, and every CI job here
 * runs on Linux — so the shell-path translation shipped unguarded. The
 * translation now takes the platform as a parameter, which is what makes it
 * checkable anywhere; `classifyWriteTarget` is still exercised natively below.
 */
describe('the shell spellings translate, on any machine', () => {
  it('reads /c/Users/... as C:\\Users\\... rather than a folder called c', () => {
    expect(fromShellPath('/c/Users/oguz/VellumCode/sessions/abc/index.html', 'win32')).toBe(
      'C:\\Users\\oguz\\VellumCode\\sessions\\abc\\index.html'
    );
  });

  it('reads the WSL spelling too', () => {
    expect(fromShellPath('/mnt/c/work/app/src/a.ts', 'win32')).toBe('C:\\work\\app\\src\\a.ts');
  });

  it('translates a bare drive root — the tail is optional on purpose', () => {
    // Tightening the pattern to require a tail is the plausible cleanup that
    // this test exists to stop.
    expect(fromShellPath('/c', 'win32')).toBe('C:\\');
    expect(fromShellPath('/mnt/d', 'win32')).toBe('D:\\');
  });

  it('leaves a real Windows path alone', () => {
    expect(fromShellPath('C:\\work\\app\\a.ts', 'win32')).toBe('C:\\work\\app\\a.ts');
    expect(fromShellPath('src/a.ts', 'win32')).toBe('src/a.ts');
  });

  it('is a no-op off Windows, where /c/... is a real directory', () => {
    expect(fromShellPath('/c/Users/oguz/a.ts', 'linux')).toBe('/c/Users/oguz/a.ts');
    expect(fromShellPath('/mnt/c/work/a.ts', 'darwin')).toBe('/mnt/c/work/a.ts');
  });
});

describe('a path written the way the shell writes it', () => {
  const winOnly = process.platform === 'win32' ? it : it.skip;

  winOnly('reads /c/Users/... as C:\\Users\\... rather than a folder called c', () => {
    const inScratch = classifyWriteTarget(
      '/c/Users/oguz/VellumCode/sessions/abc/index.html',
      null,
      'C:\\Users\\oguz\\VellumCode',
      'C:\\Users\\oguz'
    );
    // Before the translation this resolved to C:\c\Users\… — outside every
    // root, which is how a write into the agent's own session folder asked for
    // approval in bypass mode (user screenshot 2026-09-14).
    expect(inScratch.scope).toBe('scratch');
  });

  winOnly('reads the WSL spelling too', () => {
    const target = classifyWriteTarget(
      '/mnt/c/work/app/src/a.ts',
      'C:\\work\\app',
      'C:\\Users\\oguz\\VellumCode',
      'C:\\Users\\oguz'
    );
    expect(target.scope).toBe('inside');
  });

  winOnly('leaves a real absolute path alone', () => {
    const target = classifyWriteTarget(
      'C:\\Users\\oguz\\Desktop\\note.md',
      'C:\\work\\app',
      'C:\\Users\\oguz\\VellumCode',
      'C:\\Users\\oguz'
    );
    expect(target.scope).toBe('outside');
  });
});

describe('the app scratch tree', () => {
  it('is scratch however the path is spelled', () => {
    const scratch = process.platform === 'win32' ? 'C:\\Users\\o\\VellumCode' : '/home/o/VellumCode';
    const home = process.platform === 'win32' ? 'C:\\Users\\o' : '/home/o';
    const abs =
      process.platform === 'win32'
        ? 'C:\\Users\\o\\VellumCode\\sessions\\abc\\index.html'
        : '/home/o/VellumCode/sessions/abc/index.html';
    // Spelled in full, with no project bound: the session folder the harness
    // itself chose is not "outside".
    expect(classifyWriteTarget(abs, null, scratch, home).scope).toBe('scratch');
  });
});
