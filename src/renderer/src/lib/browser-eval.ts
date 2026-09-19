/**
 * Running the model's own expression inside the page, and saying what happened.
 *
 * `eval` is how the agent checks its own work — it writes something like
 * `JSON.stringify({url, h1, price, cartBadge, errors})` and reads the answer
 * back. Mined from this machine's archive: `browser` is 55 real calls at an
 * 11% fault rate, and six of those failures were one shape —
 *
 *   browser eval failed: Error invoking remote method '…': Error: Script
 *   failed to execute, this normally means an error was thrown.
 *
 * which is Electron's sentence for "the script did not come back" and says
 * nothing about which script or why. Three things reach it, and one of them
 * is not a mistake at all:
 *
 *   0. A TRAILING SEMICOLON. `(step();)` does not parse, so the wrapper made
 *      a syntax error out of the way everyone types a console line. Four of
 *      those six failures were `step(); step();` and one was `step();` alone.
 *      It is stripped now and the call simply works.
 *   1. The expression THREW — `document.querySelector('#x').textContent` on a
 *      page where `#x` is not there. Catchable, and the page knows the error.
 *   2. The model sent STATEMENTS where an expression was asked for —
 *      `const a = 1; JSON.stringify(a)`. That is a parse error, so nothing
 *      inside the script ever runs and no `try` can see it.
 *
 * So the wrapper catches the first and reports it precisely, and the caller
 * recognises the second from the outer rejection and answers with the shape
 * that works. Neither is a change to what `eval` can do; both are the
 * difference between a model that fixes its call and one that guesses.
 */

/** What the page sends back: always a string, because a string always clones
 *  across the IPC boundary and a DOM node or a circular object does not. */
export interface EvalOutcome {
  ok: boolean;
  /** The value, already stringified. Present when `ok`. */
  value?: string;
  /** The page's own error text, stack first line included. Present when not. */
  error?: string;
}

/**
 * The script actually evaluated in the page.
 *
 * `JSON.stringify` of the envelope, not the envelope — `executeJavaScript`
 * resolves through a structured clone, and a plain string is the only shape
 * that cannot fail that step for a reason unrelated to the model's code.
 */
export function wrapEvalExpression(expression: string): string {
  // A trailing semicolon is not a mistake, it is how a console line is typed —
  // and `(step();)` does not parse, so leaving it turned a working call into a
  // syntax error of the wrapper's own making. Four of the archive's six eval
  // failures were `step(); step();` and one was `step();` alone.
  const trimmed = expression.replace(/[\s;]+$/, '');
  const expr = trimmed === '' ? 'null' : trimmed;
  return `(() => {
  try {
    const v = (${expr});
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return JSON.stringify({ ok: true, value: s === undefined ? String(v) : s });
  } catch (e) {
    const first = e && e.stack ? String(e.stack).split('\\n')[0] : String(e);
    return JSON.stringify({ ok: false, error: first });
  }
})()`;
}

/** Read the envelope back. Anything that is not one is treated as a plain
 *  value, so a wrapper change cannot silently turn results into failures. */
export function readEvalOutcome(raw: unknown): EvalOutcome {
  if (typeof raw !== 'string') return { ok: true, value: String(raw ?? '') };
  try {
    const parsed = JSON.parse(raw) as Partial<EvalOutcome>;
    if (parsed && typeof parsed === 'object' && typeof parsed.ok === 'boolean') {
      return parsed.ok
        ? { ok: true, value: String(parsed.value ?? '') }
        : { ok: false, error: String(parsed.error ?? 'the expression threw') };
    }
  } catch {
    /* not our envelope */
  }
  return { ok: true, value: raw };
}

/**
 * What to say when the script never ran at all.
 *
 * Electron's own message is the same sentence whatever went wrong, so the
 * useful half has to come from us: the expression is quoted back (cut, because
 * a model that pasted a whole file into `expression` needs to see that, not to
 * be handed it again), and the fix is named.
 */
export function describeEvalSyntaxFailure(expression: string, electronSaid: string): string {
  const shown = expression.length > 200 ? `${expression.slice(0, 200)}…` : expression;
  // A keyword test misses the shape this archive actually sends —
  // `step(); step(); step();` declares nothing — and then blames brackets that
  // are fine. A semicolon with code after it is two statements whatever they
  // are made of. (A semicolon inside a string would be a false positive; this
  // function only runs AFTER the parse failed, so the cost of that is nil.)
  const separates = /;\s*\S/.test(expression.replace(/[\s;]+$/, ''));
  const looksLikeStatements =
    separates || /(^|[\s;])(const|let|var|return|if|for|while)\s/.test(expression);
  const fix = looksLikeStatements
    ? 'eval takes ONE expression, and this reads as statements. Wrap them: (() => { …; return x })()'
    : 'eval takes ONE expression. Check the brackets and quotes in it.';
  return `the expression could not be run: ${fix}\n\nSent: ${shown}\n\n(${electronSaid})`;
}
