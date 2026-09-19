import { describe, it, expect } from 'vitest';
import { describeEditFailure } from './file-ops';
import { faultShapeOf } from '../telemetry/tool-metrics';

/**
 * Editing a file that is not there any more.
 *
 * The read-before-edit guard already answers the common case: a model that
 * never read the file, and cannot read it now, is told to check the path with
 * `list_files`. The other case is a file the model DID read and that has since
 * gone — a write the user rejected, a `rm` from `execute_command`, a rename.
 * That fell through to `catch (err)` and reached the model as Node's own
 * sentence:
 *
 *   Failed to edit C:\…\test\strings.test.js: ENOENT: no such file or
 *   directory, open 'C:\…\test\strings.test.js'
 *
 * which names the path twice and the fix zero times. Measured in a
 * `gpt-oss:20b-cloud` eval run it was two of that run's four fault shapes; the
 * model's next move after it is a guess.
 *
 * `write_to_file` is the fix, and the message says so — the file does not
 * exist, so there is nothing to search.
 */

const err = (code: string, message: string): NodeJS.ErrnoException =>
  Object.assign(new Error(message), { code });

describe('describeEditFailure', () => {
  it('tells the model to create the file it tried to edit', () => {
    const msg = describeEditFailure(
      err('ENOENT', "ENOENT: no such file or directory, open 'C:/repo/test/strings.test.js'"),
      'test/strings.test.js'
    );
    expect(msg).toContain('test/strings.test.js');
    expect(msg).toMatch(/no longer exists|does not exist/);
    expect(msg).toContain('write_to_file');
  });

  it('does not repeat the path Node already put in its message', () => {
    const msg = describeEditFailure(
      err('ENOENT', "ENOENT: no such file or directory, open 'C:/repo/a.ts'"),
      'a.ts'
    );
    expect(msg).not.toContain('ENOENT');
  });

  it('names a permission failure as itself — creating the file is not the fix', () => {
    const msg = describeEditFailure(err('EACCES', 'EACCES: permission denied'), 'a.ts');
    expect(msg).toContain('a.ts');
    expect(msg).toContain('permission denied');
    expect(msg).not.toContain('write_to_file');
  });

  it('passes an unknown failure through rather than inventing a cause', () => {
    const msg = describeEditFailure(new Error('disk on fire'), 'a.ts');
    expect(msg).toContain('disk on fire');
    expect(msg).toContain('a.ts');
  });

  it('survives something that is not an Error', () => {
    expect(describeEditFailure('weird', 'a.ts')).toContain('weird');
  });

  it('is one shape in telemetry, so the lesson is the fix and not a path', () => {
    // `faultShapeOf` keeps the first line with every number blanked. Two
    // different missing files have to collapse to ONE shape or the pitfalls
    // section learns a list of filenames instead of a rule.
    const a = faultShapeOf(describeEditFailure(err('ENOENT', 'ENOENT: x'), 'test/strings.test.js'));
    const b = faultShapeOf(describeEditFailure(err('ENOENT', 'ENOENT: y'), 'src/util/other.js'));
    expect(a).toBe(b);
    expect(a).toContain('write_to_file');
  });
});
