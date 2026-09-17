import { logger } from '../core/logger';

/**
 * Tell a filesystem refusal apart from a filesystem failure, and log each as
 * what it is.
 *
 * The rule this follows is the project's own: `ERROR` is for something a human
 * must look at, and an error nobody needs to act on is not `ERROR`. Every
 * handler in `ipc/workspace.ts` took the same shape — `catch (err) {
 * logger.error('X failed:', err) }` — so a user typing a path that does not
 * exist landed in the error log beside a genuine fault.
 *
 * Measured on this machine's `main.log`: fourteen error lines in the whole
 * file, and nine of them were one incomplete path (`C:\Users\oguz\Desktop\ling`)
 * typed into `/workspace`. The handler behaved correctly and told the user with
 * a toast; only the log lied about the severity. An error log that is mostly
 * typos is an error log nobody mines — and mining it is how the malformed
 * tool-call defect was found the same day.
 *
 * This is the same distinction `ToolResult.errorKind` already draws between a
 * `refusal` and a `fault`, in the same vocabulary.
 */

/**
 * Codes that mean "the path the user gave is not what they think it is".
 *
 * Deliberately NOT a catch-all: an EMFILE (out of descriptors), an EIO or an
 * EBUSY is the app or the machine in trouble and must keep its ERROR.
 */
const USER_PATH_CODES = new Set([
  'ENOENT', // not there
  'ENOTDIR', // a file where a directory was expected
  'EISDIR', // a directory where a file was expected
  'EEXIST', // already there
  'ENOTEMPTY', // refusing to clobber
  'EACCES', // not allowed — the user's to resolve, not a bug
  'EPERM',
  'EINVAL', // a name the filesystem will not take
]);

/** The errno, when the thrown thing carries one. */
export function fsErrorCode(err: unknown): string | undefined {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** True when this is the user pointing at the wrong place, not a defect. */
export function isUserPathRefusal(err: unknown): boolean {
  const code = fsErrorCode(err);
  return code !== undefined && USER_PATH_CODES.has(code);
}

/**
 * Log a failed filesystem operation at the severity it deserves.
 *
 * The message keeps the errno and the full error either way — the point is the
 * LEVEL, not saying less. A refusal is still worth a line: six of them in a row
 * is a user fighting the app.
 */
export function logFsFailure(operation: string, err: unknown): void {
  if (isUserPathRefusal(err)) {
    logger.warn(`${operation} refused (${fsErrorCode(err)}):`, err);
    return;
  }
  logger.error(`${operation} failed:`, err);
}
