import { globMatch } from '../rules/loader';

/**
 * The harness runs a skill's checks; the model does not get to decide it ran
 * them.
 *
 * A skill that ends with "run the auditor and paste the output" is a sentence
 * in a prompt. Measured on this repo's own design skill: the model called the
 * contrast script, skipped the audit, and wrote "denetim temiz" — a claim with
 * nothing behind it (user session 2026-09-14). `checks:` moves the command out
 * of the prose and into the harness, where skipping it is not an option.
 *
 * Only failures come back. A passing check is not news, and an end-of-turn
 * message that says "all good" costs a turn and buys a second summary — which
 * is exactly why the older end-of-turn nudges were removed.
 */

/** Rounds of failing checks fed back per run. One: the fix is the model's
 *  next turn, and a check that fails twice is a finding, not a loop to run. */
export const MAX_SKILL_CHECK_ROUNDS = 1;

/** How much of one check's output the model is shown. Enough to act on. */
const OUTPUT_CHARS = 4_000;

/**
 * The files this turn wrote that the skill actually covers.
 *
 * A skill with no `paths` covers everything the turn touched — it was loaded
 * deliberately, so its author's check applies to the work. A skill with
 * `paths` is a procedure for a kind of file and its check measures those.
 */
export function filesForSkill(touched: readonly string[], paths: readonly string[]): string[] {
  if (paths.length === 0) return [...touched];
  return touched.filter((file) => {
    const rel = file.replace(/\\/g, '/').replace(/^\.\//, '');
    return paths.some((glob) => globMatch(glob, rel));
  });
}

function trim(output: string): string {
  const text = output.trimEnd();
  if (text.length <= OUTPUT_CHARS) return text || '(no output)';
  // The tail is where a runner puts its summary and its failures; the head is
  // usually the banner it printed before it knew anything.
  return `… (${text.length - OUTPUT_CHARS} earlier characters hidden)\n${text.slice(-OUTPUT_CHARS)}`;
}

export function buildCheckReport(
  failures: readonly { skill: string; name: string; output: string; code: number }[]
): string {
  const blocks = failures.map((f) => {
    const status = f.code === -1 ? 'did not complete' : `exited ${f.code}`;
    return [`[${f.skill}] ${f.name} — ${status}`, '', trim(f.output)].join('\n');
  });
  return [
    `The ${failures.length === 1 ? 'check' : 'checks'} the skill declared ran after your turn and did not pass. ` +
      'This is the harness running the command, not a request to re-run it.',
    '',
    ...blocks,
    '',
    'Fix what it reports, then finish. Do not repeat the summary you already wrote — ' +
      'say only what changed.',
  ].join('\n');
}
