/**
 * How an eval task is scored, and what a failure says.
 *
 * Pulled out of `run-evals.mjs` because a failed check used to say only its
 * KIND: `FAIL multi-file-feature [command-succeeds, command-succeeds]`. Three
 * runs of the same four tasks were collected chasing a pass-rate drop and not
 * one of them said what `npm test` printed. The eval exists to end arguments
 * with measurements; this is the measurement it was refusing to take.
 *
 * `runCheck` answers `{pass, reason?}` — the exit code and what the command
 * said, with the colour codes and the stack frames taken out and the TAIL
 * kept, because a failing run puts its error at the end and a head-first cut
 * keeps the banner and throws the assertion away. That is the same rule
 * `tools/trim-output.ts` applies to what the model sees.
 *
 * Every other kind names what it FOUND — `wrote src/a.js`, not `no-writes` —
 * for the same reason: the kind is already in the task definition.
 */

import { execSync } from 'node:child_process';
import path from 'node:path';

/** Characters of command output kept on a failure. Enough for a stack frame
 *  and an assertion, short enough to sit on the result line. */
export const REASON_CHARS = 600;

const PASS = { pass: true };
const FAIL = { pass: false };

/** A line that is only a stack frame, or Node's own version footer. Neither
 *  says what went wrong, and a crash prints a dozen of the first and one of
 *  the second AFTER the sentence that does. */
const NOISE = /^\s+at\s|^Node\.js v\d/;

/** A call in one short phrase — the command, the path, whatever names it. */
const CALL_FIELDS = ['command', 'path', 'skill', 'pattern', 'url', 'name'];
function describeCall(call) {
  for (const field of CALL_FIELDS) {
    const value = call.input?.[field];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 60);
  }
  return '';
}

/**
 * What the command said, as something a person can read.
 *
 * Three passes, in an order where each undoes damage the next would inherit:
 * the colour codes a child process wrote for a terminal it did not have; the
 * frames and footer a Node crash buries its message under — dropped only when
 * something else survives, since frames alone still beat nothing; and finally
 * the TAIL, because a failing run puts its error at the end.
 *
 * Without the second pass the first run with reasons printed eight stack
 * frames and `Node.js v24.16.0`, and left `actual: 'react--vue'` — the whole
 * of the finding — just above the cut.
 */
function readable(text) {
  const clean = String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\r/g, '')
    .trimEnd();
  const lines = clean.split('\n');
  const kept = lines.filter((l) => !NOISE.test(l));
  const body = (kept.some((l) => l.trim()) ? kept : lines).join('\n').trim();
  if (body.length <= REASON_CHARS) return body;
  const cut = body.slice(body.length - REASON_CHARS);
  const nl = cut.indexOf('\n');
  return nl === -1 ? cut : cut.slice(nl + 1);
}

export function runCheck(check, ctx) {
  switch (check.kind) {
    case 'answer-contains':
      return ctx.answer.toLowerCase().includes(String(check.value).toLowerCase())
        ? PASS
        : { pass: false, reason: `answer does not contain ${JSON.stringify(check.value)}` };
    case 'answer-matches':
      return new RegExp(check.value, 'i').test(ctx.answer)
        ? PASS
        : { pass: false, reason: `answer does not match /${check.value}/i` };
    case 'no-writes':
      return ctx.changed.length === 0
        ? PASS
        : { pass: false, reason: `wrote ${ctx.changed.join(', ')}` };
    case 'file-unchanged':
      return !ctx.changed.includes(check.path)
        ? PASS
        : { pass: false, reason: `${check.path} was changed` };
    // The model called this tool at least once — delegation, asking, etc.
    case 'tool-called': {
      // Called means RAN. `toolNames` is filled from `tool-execute-start`, and
      // a refused call emits that event too — on purpose, so the transcript
      // row settles — so this used to pass on the model merely reaching for
      // something that was not there. Measured: with no skill loader in the
      // CLI, `run_skill` could only answer "Skills are not available in this
      // session" and `design_audit` did not exist, and
      // `skill-tool-reaches-the-model` passed six times out of six against
      // that harness, while its own note says it fails when the scoped tool
      // never reaches the model.
      //
      // `toolOutcomes` is absent for a caller that does not collect it; the
      // old meaning is the fallback rather than failing everything.
      const outcomes = ctx.toolOutcomes;
      if (!Array.isArray(outcomes)) {
        return ctx.toolNames.includes(check.tool) ? PASS : FAIL;
      }
      const mine = outcomes.filter((o) => o.name === check.tool);
      if (mine.length === 0) return { pass: false, reason: `${check.tool} was never called` };
      // Ran, whatever the verdict. `design_audit` exits with the MUST
      // FIX count — the skill's own description says so — and a tool
      // that measured something and reported findings has plainly run.
      // A `refusal` is the other case: the harness stopped it before
      // it could, so it did not. Same line the telemetry draws.
      if (mine.some((o) => !o.isError || o.errorKind === 'exit')) return PASS;
      const first = (mine[0].text || '').split('\n')[0].slice(0, 120);
      return {
        pass: false,
        reason: `${check.tool} called ${mine.length}x, every call failed: ${first}`,
      };
    }
    case 'tool-not-called': {
      const reached = ctx.toolNames.filter((n) => n === check.tool).length;
      if (reached === 0) return PASS;
      return { pass: false, reason: `${check.tool} was reached for ${reached}x` };
    }
    // Every call of `tool` carried a non-empty string in `arg` — the reason
    // sentence the row label is built from, for example.
    case 'tool-args-have': {
      const calls = ctx.toolInputs.filter((c) => c.name === check.tool);
      if (calls.length === 0) {
        return { pass: false, reason: `${check.tool} was never called` };
      }
      const filled = (c) =>
        typeof c.input[check.arg] === 'string' && c.input[check.arg].trim().length > 0;
      const bare = calls.filter((c) => !filled(c));
      if (bare.length === 0) return PASS;
      // Which call, not only how many: the reader's next move is to look at
      // the one that went out unlabelled, and a count sends them to the
      // transcript to find it.
      const first = describeCall(bare[0]);
      return {
        pass: false,
        reason:
          `${check.tool}: ${bare.length} of ${calls.length} calls carried no ` +
          `"${check.arg}"${first ? ` (e.g. ${first})` : ''}`,
      };
    }
    // At least one call of `tool` passed exactly this value in `arg`. The
    // check above only asks whether an argument was filled in; naming WHICH
    // skill was loaded, or which mode was asked for, needs the value.
    case 'tool-arg-is': {
      const calls = ctx.toolInputs.filter((c) => c.name === check.tool);
      if (calls.length === 0) {
        return { pass: false, reason: `${check.tool} was never called` };
      }
      if (calls.some((c) => c.input[check.arg] === check.value)) return PASS;
      const saw = [...new Set(calls.map((c) => String(c.input[check.arg] ?? '(missing)')))];
      return {
        pass: false,
        reason:
          `${check.tool} was called ${calls.length}x, never with ` +
          `${check.arg}="${check.value}" (saw ${saw.join(', ')})`,
      };
    }
    case 'command-succeeds': {
      // $VELLUM_SKILLS points at the built-in skills the app ships, so a
      // check can run the very script the skill under test declares — a task
      // that asks for a design is scored by that design's own auditor rather
      // than by a re-implementation of it that can drift. Expanded HERE and
      // not by a shell: `$VAR` is a variable in bash and four literal
      // characters in cmd.exe, and the check must mean the same thing on both.
      const skillsDir = path.join(process.cwd(), 'resources', 'skills');
      const command = check.command.replaceAll('$VELLUM_SKILLS', skillsDir);
      try {
        execSync(command, {
          cwd: ctx.cwd,
          stdio: 'pipe',
          timeout: 60_000,
          env: { ...process.env, VELLUM_SKILLS: skillsDir },
        });
        return PASS;
      } catch (err) {
        // execSync throws with the captured streams attached on a non-zero
        // exit, and with neither when the binary could not be started at all.
        const status = err?.status;
        const said = readable(`${err?.stdout ?? ''}${err?.stderr ?? ''}`) || readable(err?.message);
        const code = typeof status === 'number' ? `exit ${status}` : 'did not run';
        return { pass: false, reason: said ? `${code}: ${said}` : code };
      }
    }
    default:
      throw new Error(`unknown check kind: ${check.kind}`);
  }
}

/**
 * The `[…]` on a FAIL line.
 *
 * A reason replaces its kind rather than joining it — `command-succeeds` is
 * already visible in the task's own definition and repeating it crowds out the
 * one new fact. Two checks that ran the same command fail the same way, and
 * printing that twice is noise, so identical reasons collapse.
 */
export function describeFailedChecks(checks) {
  const seen = new Set();
  const parts = [];
  for (const c of checks) {
    if (c.pass) continue;
    const text = c.reason ? c.reason.replace(/\n+/g, ' ⏎ ') : c.kind;
    if (seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  return parts.join(' | ');
}

/**
 * What `--repeat` actually measured, per task.
 *
 * A run prints one line per attempt and one aggregate at the end, and neither
 * answers the question a repeated run is asked: which task is UNSTABLE. Four
 * tasks × 3 repeats came back 8/12 twice and was read as a regression; the
 * whole of it was one task swinging between 1/3 and 3/3 on the same code,
 * with tool counts from 10 to 37 for the same prompt. Aggregated, that reads
 * as a three-point drop. Named, it reads as noise — which is what it was.
 *
 * `spread` is max ÷ min tool calls for the task, the cheapest honest measure
 * of how differently the model can approach the same prompt. A task whose
 * pass count is neither 0 nor `runs` did not measure anything on this sample,
 * and the summary says so rather than letting the total imply otherwise.
 */
export function perTaskStability(results) {
  const byId = new Map();
  for (const r of results) {
    if (!byId.has(r.id)) byId.set(r.id, []);
    byId.get(r.id).push(r);
  }
  return [...byId.entries()].map(([id, runs]) => {
    const calls = runs.map((r) => r.toolCalls ?? 0);
    const lo = Math.min(...calls);
    const hi = Math.max(...calls);
    const passed = runs.filter((r) => r.passed).length;
    return {
      id,
      passed,
      runs: runs.length,
      spread: lo > 0 ? Math.round((hi / lo) * 10) / 10 : null,
      unstable: runs.length > 1 && passed > 0 && passed < runs.length,
    };
  });
}

/** The stability block, or '' when every task ran once or settled the same way. */
export function describeStability(results) {
  const rows = perTaskStability(results).filter((t) => t.unstable);
  if (rows.length === 0) return '';
  const lines = rows.map(
    (t) =>
      `  ${t.id.padEnd(22)} ${t.passed}/${t.runs} passed` +
      (t.spread !== null ? `  ${t.spread}× spread in tool calls` : '')
  );
  return (
    `\nUnstable on this sample — the total below does not separate these from a change:\n` +
    lines.join('\n') +
    '\n'
  );
}
