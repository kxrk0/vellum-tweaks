import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { logger } = await import('../core/logger');
const { logFsFailure, isUserPathRefusal, fsErrorCode } = await import('./fs-failure');

/**
 * The project's own rule: `ERROR` is for something a human must look at, and an
 * error nobody needs to act on is not `ERROR`.
 *
 * Every handler in `ipc/workspace.ts` took the same shape — `logger.error('X
 * failed:', err)` — so a user typing a path that does not exist landed in the
 * error log beside a genuine fault. Measured on this machine's `main.log`:
 * fourteen error lines in the whole file, NINE of them one incomplete path
 * (`C:\Users\oguz\Desktop\ling`) typed into `/workspace`. The handler was
 * right and told the user with a toast; only the log lied about the severity.
 *
 * That matters because mining this log is how the malformed tool-call defect
 * was found the same day, and a log that is mostly typos is a log nobody mines.
 */
const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: operation failed`), { code });

describe('a path the user got wrong is not an error', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it.each(['ENOENT', 'ENOTDIR', 'EISDIR', 'EEXIST', 'ENOTEMPTY', 'EACCES', 'EPERM', 'EINVAL'])(
    '%s is a refusal, logged as a warning',
    (code) => {
      logFsFailure('OpenAtPath', errno(code));
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      // The level changes; the diagnosis does not. The code stays in the line.
      expect(vi.mocked(logger.warn).mock.calls[0]![0]).toContain(code);
      expect(vi.mocked(logger.warn).mock.calls[0]![0]).toContain('OpenAtPath');
    }
  );

  it.each(['EMFILE', 'EIO', 'EBUSY', 'ENOSPC'])(
    '%s is the machine in trouble and keeps its ERROR',
    (code) => {
      logFsFailure('ListFiles', errno(code));
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    }
  );

  it('something without an errno is an error, because it is unexplained', () => {
    logFsFailure('Search', new Error('boom'));
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a thrown non-Error does not crash the logger', () => {
    logFsFailure('Copy', 'just a string');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('reads the code off the error, and nothing off things without one', () => {
    expect(fsErrorCode(errno('ENOENT'))).toBe('ENOENT');
    expect(fsErrorCode(new Error('x'))).toBeUndefined();
    expect(fsErrorCode(null)).toBeUndefined();
    expect(isUserPathRefusal(errno('ENOENT'))).toBe(true);
    expect(isUserPathRefusal(errno('EIO'))).toBe(false);
  });
});

/**
 * The whole family had to move, not the one site the log happened to show —
 * every handler in that file answers a path the user chose.
 */
describe('every workspace handler routes through it', () => {
  const src = fs.readFileSync(path.resolve(__dirname, 'workspace.ts'), 'utf8');

  it('no handler still logs a filesystem failure as a bare error', () => {
    expect(src).not.toMatch(/logger\.error\('[A-Za-z]+ failed:', err\)/);
  });

  it('every one of them calls the classifier', () => {
    // Thirteen when this was written; the fourteenth was the attached-roots
    // store, which writes a userData file on the same user-chosen-path terms.
    // Back to thirteen on 2026-09-19: the `ListFiles` handler went with the
    // channel, whose only consumer — the rail Files tab — was deleted as an
    // IDE surface in 2026-09-02, leaving a four-layer walker nothing called.
    const calls = src.match(/logFsFailure\('[A-Za-z]+', err\)/g) ?? [];
    expect(calls.length).toBe(13);
  });

  it('a successful open is still an info line', () => {
    // The point was the severity of failures, not going quiet about success.
    expect(src).toContain("logger.info(`Workspace opened at path: ${absPath}`)");
  });
});
