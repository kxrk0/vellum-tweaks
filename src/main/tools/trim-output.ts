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
