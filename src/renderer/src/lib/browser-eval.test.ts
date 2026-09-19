import { describe, it, expect } from 'vitest';
import {
  wrapEvalExpression,
  readEvalOutcome,
  describeEvalSyntaxFailure,
} from './browser-eval';

/**
 * The wall the archive found.
 *
 * `node scripts/mine-transcripts.mjs` over this machine's 466 real tool calls
 * ranked the failure shapes by how many calls were spent on them. Second on
 * that list, six calls, was one sentence:
 *
 *   browser eval failed: Error invoking remote method '…': Error: Script
 *   failed to execute, this normally means an error was thrown.
 *
 * `eval` is the action the model uses to check its own work — 64 of 102
 * browser calls in an earlier count were reading state back out of the page —
 * so a failure it cannot read is a turn it cannot close.
 *
 * The wrapper is evaluated by a real JS engine here rather than asserted as a
 * string: a wrapper that is subtly malformed would pass a substring check and
 * fail in the page, which is the exact class of bug it exists to remove.
 */

/** Run the wrapper the way the page would, with `new Function`. */
const run = (expression: string): unknown =>
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(`return ${wrapEvalExpression(expression)}`)();

describe('wrapEvalExpression', () => {
  it('returns the value, stringified, for an ordinary expression', () => {
    expect(readEvalOutcome(run('1 + 1'))).toEqual({ ok: true, value: '2' });
  });

  it('keeps a string as itself rather than quoting it again', () => {
    expect(readEvalOutcome(run('"Checkout"'))).toEqual({ ok: true, value: 'Checkout' });
  });

  it('carries an object back as JSON — the shape the model actually sends', () => {
    const out = readEvalOutcome(run('({url: "/cart", items: 2})'));
    expect(JSON.parse(out.value!)).toEqual({ url: '/cart', items: 2 });
  });

  it('reports what threw, instead of Electron reporting that something did', () => {
    const out = readEvalOutcome(run('document.querySelector("#nope").textContent'));
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/TypeError|not defined|null/);
  });

  it('survives a value JSON cannot take, which used to fail the whole call', () => {
    const out = readEvalOutcome(run('(() => { const a = {}; a.self = a; return a })()'));
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/circular/i);
  });

  it('says undefined rather than coming back empty', () => {
    // JSON.stringify(undefined) is undefined, so the old wrapper resolved with
    // nothing and the model read "the page returned nothing" for a call that
    // had in fact run.
    expect(readEvalOutcome(run('undefined'))).toEqual({ ok: true, value: 'undefined' });
  });

  it('treats an empty expression as null rather than as a syntax error', () => {
    expect(readEvalOutcome(run('   '))).toEqual({ ok: true, value: 'null' });
  });
});

describe('readEvalOutcome', () => {
  it('passes a bare value through, so a wrapper change cannot look like a failure', () => {
    expect(readEvalOutcome('just text')).toEqual({ ok: true, value: 'just text' });
    expect(readEvalOutcome(42)).toEqual({ ok: true, value: '42' });
  });

  it('does not mistake the page’s own JSON for an envelope', () => {
    const out = readEvalOutcome('{"ok":"yes","value":1}');
    expect(out.ok).toBe(true);
    expect(out.value).toBe('{"ok":"yes","value":1}');
  });
});

describe('describeEvalSyntaxFailure', () => {
  /**
   * The archive's own shape, which the first pass at this missed.
   *
   * Four of those six failures were `step(); step(); step();` and one was
   * `step();` alone. A trailing semicolon is not a mistake in a console — it
   * is how everyone types — but `(step();)` does not parse, so the wrapper
   * turned a working call into a syntax error of its own making.
   */
  it('takes a trailing semicolon, which is how a console line is typed', () => {
    expect(readEvalOutcome(run('1 + 1;'))).toEqual({ ok: true, value: '2' });
  });

  it('takes several of them, and the whitespace around them', () => {
    expect(readEvalOutcome(run('  1 + 1 ;; '))).toEqual({ ok: true, value: '2' });
  });

  it('still refuses real statements rather than running half of them', () => {
    // Two statements are two statements; only the caller's message can help.
    expect(() => run('const a = 1; a + 1')).toThrow();
  });

  it('names the fix when the model sent statements', () => {
    const msg = describeEvalSyntaxFailure(
      'const a = 1; JSON.stringify(a)',
      'Script failed to execute'
    );
    expect(msg).toContain('ONE expression');
    expect(msg).toContain('(() => {');
    expect(msg).toContain('const a = 1');
  });

  it('recognises statements that use no keyword at all', () => {
    // `step(); step();` has no const/let/return in it, so a keyword test says
    // "your brackets are wrong" about brackets that are fine. It is the
    // archive's most common eval failure.
    const msg = describeEvalSyntaxFailure('step(); step(); step();', 'Script failed to execute');
    expect(msg).toContain('statements');
    expect(msg).not.toContain('brackets');
  });

  it('recognises a lone statement, which carries no separator to find', () => {
    // One declaration and no semicolon: nothing separates it from anything,
    // so only the keyword says what it is.
    const msg = describeEvalSyntaxFailure('const total = 1 + 1', 'Script failed to execute');
    expect(msg).toContain('statements');
  });

  it('does not blame statements for an expression with a bracket wrong', () => {
    const msg = describeEvalSyntaxFailure('JSON.stringify({a: 1)', 'Script failed to execute');
    expect(msg).toContain('brackets');
    expect(msg).not.toContain('reads as statements');
  });

  it('cuts a huge expression instead of handing it back whole', () => {
    const msg = describeEvalSyntaxFailure('x'.repeat(5000), 'boom');
    expect(msg.length).toBeLessThan(600);
    expect(msg).toContain('…');
  });

  it('keeps what the platform said, in brackets, for a human reading the log', () => {
    expect(describeEvalSyntaxFailure('a(', 'Script failed to execute')).toContain(
      'Script failed to execute'
    );
  });
});
