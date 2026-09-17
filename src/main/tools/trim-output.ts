/**
 * Tool-result trimming. A single `read_file` on a 500 KB log, or a wide grep,
 * would otherwise balloon the agent's history past the model's context window.
 * We cap any one tool result fed back into the model.
 *
 * The trim is LINE-AWARE: it keeps whole lines from the head and tail and tells
 * the model EXACTLY which line range was hidden, so it can re-request the gap
 * precisely (offset/limit) instead of re-reading the whole file or guessing.
 * A pathological single-giant-line payload (minified bundle, base64 blob) has
 * no line structure to preserve, so it falls back to a raw character slice.
 *
 * Pure + dependency-free so it can be unit-tested without the electron-coupled
 * agent module.
 */

/** Soft cap for any single tool result. ~32 KB ≈ 8k tokens worst-case. */
export const TOOL_RESULT_MAX_CHARS = 32_000;
export const TOOL_RESULT_HEAD_CHARS = 20_000;
export const TOOL_RESULT_TAIL_CHARS = 8_000;
/**
 * Line cap, checked alongside the character cap.
 *
 * A wide grep or a `git log` over a big repo produces thousands of NARROW
 * lines — well under the byte budget and still far too much to hand a model
 * whole. Bytes and lines are different ways to be too big, so both are capped.
 */
export const TOOL_RESULT_MAX_LINES = 2000;

/**
 * Lines that mean something went wrong.
 *
 * Head-and-tail is the right shape for a file or a listing, and the WRONG one
 * for a command that failed. A test run opens with a banner and closes with a
 * count; the assertion that actually failed sits in the middle, which is
 * precisely the part head-and-tail throws away. The model then reads
 * "2 failed" with no idea what failed, and spends a turn re-running the same
 * command to find out.
 *
 * Kept deliberately narrow — a pattern that fires on ordinary output would
 * pull the trim toward noise. These are anchored to line starts or to strings
 * no passing run emits.
 */
const FAILURE_PATTERNS: readonly RegExp[] = [
  /^\s*(FAIL|FAILED|FAILURES?)\b/i,          // vitest / jest / pytest / gradle
  /^\s*[✕✗×]\s/u,                             // test-runner failure marks
  /\berror TS\d+\b/,                          // tsc
  /^\s*(Error|TypeError|ReferenceError|SyntaxError|AssertionError)\b/,
  /^\s*npm ERR!/,
  /^\s*(Expected|Received)\b/,                // assertion diffs
  /^\s*Traceback \(most recent call last\)/,  // python
  /^\s*panic:/,                               // go
  /^\s*\d+\)\s/,                              // mocha's numbered failure list
  /^\s*error(\[[A-Z]\d+\])?:/i,               // rustc, cargo, generic tooling
  // Vitest prints WHERE the assertion failed on its own line, below the
  // Expected/Received diff: ` ❯ src/main/tools/file-ops.test.ts:564:21`,
  // followed by the code frame. Measured on a real failing run of this repo
  // padded to a multi-file suite, that line and its frame fell OUTSIDE the
  // ±6 window around `AssertionError:` — the diff in between uses the six up
  // — so the model was told what failed and never where. Requiring
  // `path:line:col` rather than a bare `❯` is what keeps this off ordinary
  // output: `❯ ` at the start of a line is also the starship / oh-my-posh
  // shell prompt, and execute_command results carry prompts.
  /^\s*❯\s+\S+:\d+:\d+/u,
];

/** Context kept around each failure line so a bare assertion reads in place. */
const FAILURE_CONTEXT_LINES = 6;

/** Merged [start, end) line ranges that look like failures. Empty when none. */
export function findFailureRegions(lines: string[]): Array<[number, number]> {
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FAILURE_PATTERNS.some((re) => re.test(line))) hits.push(i);
  }
  if (hits.length === 0) return [];

  const regions: Array<[number, number]> = [];
  for (const i of hits) {
    const start = Math.max(0, i - FAILURE_CONTEXT_LINES);
    const end = Math.min(lines.length, i + FAILURE_CONTEXT_LINES + 1);
    const last = regions[regions.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else regions.push([start, end]);
  }
  return regions;
}

/** Cheap line count without allocating the split array. */
export function countLines(content: string): number {
  let lines = 1;
  for (const ch of content) if (ch === '\n') lines++;
  return lines;
}

/** Whether a result exceeds either budget — the single definition of "too big". */
export function exceedsBudget(content: string): boolean {
  return content.length > TOOL_RESULT_MAX_CHARS || countLines(content) > TOOL_RESULT_MAX_LINES;
}

/** Raw character slice — fallback for content with no usable line structure. */
function charSliceTrim(content: string, hint?: string): string {
  const dropped = content.length - TOOL_RESULT_HEAD_CHARS - TOOL_RESULT_TAIL_CHARS;
  const recovery = hint ?? 're-run with a narrower path / line range / grep if you need the dropped section';
  return (
    content.slice(0, TOOL_RESULT_HEAD_CHARS) +
    `\n\n... [${dropped.toLocaleString('en-US')} characters truncated to keep the context window healthy. ` +
    `${recovery}] ...\n\n` +
    content.slice(-TOOL_RESULT_TAIL_CHARS)
  );
}

/** Lines of opening banner kept — the command, the runner, the config line. */
const FAILURE_HEAD_LINES = 30;
/** Lines of closing summary kept — the counts a run ends on. */
const FAILURE_TAIL_LINES = 30;

/**
 * Keep the banner, the failures, and the summary; drop the passes between.
 * Returns null when the shape does not fit the budget, so the caller can fall
 * back to head-and-tail rather than emit something worse.
 */
function trimAroundFailures(
  lines: string[],
  regions: Array<[number, number]>,
  hint?: string
): string | null {
  const total = lines.length;
  const headEnd = Math.min(FAILURE_HEAD_LINES, total);
  const tailStart = Math.max(headEnd, total - FAILURE_TAIL_LINES);

  const join = (from: number, to: number): string => lines.slice(from, to).join('\n');
  const head = join(0, headEnd);
  const tail = tailStart < total ? join(tailStart, total) : '';

  // Only the part of each region that the banner and summary don't already
  // cover — a failure inside either is kept by that slice, not twice.
  const middle = regions
    .map(([s, e]): [number, number] => [Math.max(s, headEnd), Math.min(e, tailStart)])
    .filter(([s, e]) => e > s);
  if (middle.length === 0) return null;

  let budget = TOOL_RESULT_MAX_CHARS - head.length - tail.length;
  if (budget <= 0) return null;

  const kept: string[] = [];
  let shownRegions = 0;
  let hiddenLines = 0;
  let prevEnd = headEnd;

  for (const [s, e] of middle) {
    const block = join(s, e);
    // +80 covers the gap marker that precedes the block.
    if (block.length + 80 > budget) {
      hiddenLines += e - s;
      continue;
    }
    if (s > prevEnd) {
      kept.push(`... [${(s - prevEnd).toLocaleString('en-US')} passing lines hidden] ...`);
    }
    kept.push(block);
    budget -= block.length + 80;
    prevEnd = e;
    shownRegions++;
  }
  if (shownRegions === 0) return null;
  if (tailStart > prevEnd) {
    kept.push(`... [${(tailStart - prevEnd).toLocaleString('en-US')} passing lines hidden] ...`);
  }

  const recovery =
    hint ?? 'Re-run the command to see the full output, or narrow it to one test/file.';
  const note =
    `[output trimmed to the ${shownRegions} failing section(s) of ${total.toLocaleString('en-US')} lines` +
    (hiddenLines > 0
      ? `; ${hiddenLines.toLocaleString('en-US')} further failure lines did not fit`
      : '') +
    `. ${recovery}]`;

  return [head, ...kept, tail, '', note].filter((s) => s !== '').join('\n');
}

/**
 * Trim a tool result to the context budget, preserving whole lines and
 * reporting the exact hidden line range. Returns the content unchanged when it
 * already fits.
 *
 * @param hint what the caller can do to recover the hidden part. ToolOutputStore
 *   passes the path it saved the full text to; without one the marker falls back
 *   to advising a narrower re-run.
 */
export function truncateToolOutput(content: string, hint?: string): string {
  if (!exceedsBudget(content)) return content;

  const lines = content.split('\n');
  const total = lines.length;

  // A failing run gets a different shape: keep the banner, every failure, and
  // the summary — drop the passes in between. Falls through to head-and-tail
  // when nothing looks like a failure, or when the failures alone are so large
  // that keeping them saves nothing.
  const regions = findFailureRegions(lines);
  if (regions.length > 0) {
    const byFailure = trimAroundFailures(lines, regions, hint);
    if (byFailure !== null && byFailure.length < content.length) return byFailure;
  }
  // Split the line allowance the same way as the character allowance, so a
  // result that is over on lines alone still gets a head-and-tail preview.
  const headLineBudget = Math.ceil(TOOL_RESULT_MAX_LINES / 2);
  const tailLineBudget = Math.floor(TOOL_RESULT_MAX_LINES / 2);

  // Accumulate whole lines from the head until either budget is hit.
  let headEnd = 0; // exclusive — lines[0..headEnd) are kept
  let headChars = 0;
  while (headEnd < total && headEnd < headLineBudget) {
    const cost = lines[headEnd]!.length + 1; // +1 for the '\n'
    if (headChars + cost > TOOL_RESULT_HEAD_CHARS) break;
    headChars += cost;
    headEnd++;
  }

  // Accumulate whole lines from the tail until either budget is hit.
  let tailStart = total; // inclusive-from — lines[tailStart..total) are kept
  let tailChars = 0;
  while (tailStart > headEnd && total - tailStart < tailLineBudget) {
    const cost = lines[tailStart - 1]!.length + 1;
    if (tailChars + cost > TOOL_RESULT_TAIL_CHARS) break;
    tailChars += cost;
    tailStart--;
  }

  // No usable line structure (giant single line / huge lines exhausting both
  // budgets, or nothing left hidden) → fall back to the raw character slice.
  if (headEnd === 0 || tailStart === total || tailStart <= headEnd) {
    return charSliceTrim(content, hint);
  }

  const hiddenLines = tailStart - headEnd;
  const hiddenChars = content.length - headChars - tailChars;
  const head = lines.slice(0, headEnd).join('\n');
  const tail = lines.slice(tailStart).join('\n');

  const recovery =
    hint ?? 'Re-read with a narrower line range (start_line/end_line) or grep to see the hidden section.';
  const trimmed =
    head +
    `\n\n... [lines ${(headEnd + 1).toLocaleString('en-US')}–${tailStart.toLocaleString('en-US')} hidden: ` +
    `${hiddenLines.toLocaleString('en-US')} lines / ${hiddenChars.toLocaleString('en-US')} chars trimmed to keep ` +
    `the context window healthy. Showing lines 1–${headEnd.toLocaleString('en-US')} and ` +
    `${(tailStart + 1).toLocaleString('en-US')}–${total.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}. ` +
    `${recovery}] ...\n\n` +
    tail;

  // A result can break the LINE budget while sitting well inside the character
  // one — 2,010 one-character lines, say. Hiding ten of them costs more in
  // marker text than it saves, so the trim would make the payload bigger.
  // Hand back the original instead of paying to explain a saving that isn't
  // there.
  return trimmed.length < content.length ? trimmed : content;
}
