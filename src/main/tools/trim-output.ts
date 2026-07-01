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

/** Raw character slice — fallback for content with no usable line structure. */
function charSliceTrim(content: string): string {
  const dropped = content.length - TOOL_RESULT_HEAD_CHARS - TOOL_RESULT_TAIL_CHARS;
  return (
    content.slice(0, TOOL_RESULT_HEAD_CHARS) +
    `\n\n... [${dropped.toLocaleString('en-US')} characters truncated to keep the context window healthy; ` +
    `re-run with a narrower path / line range / grep if you need the dropped section] ...\n\n` +
    content.slice(-TOOL_RESULT_TAIL_CHARS)
  );
}

/**
 * Trim a tool result to the context budget, preserving whole lines and
 * reporting the exact hidden line range. Returns the content unchanged when it
 * already fits.
 */
export function truncateToolOutput(content: string): string {
  if (content.length <= TOOL_RESULT_MAX_CHARS) return content;

  const lines = content.split('\n');
  const total = lines.length;

  // Accumulate whole lines from the head until the head char budget is hit.
  let headEnd = 0; // exclusive — lines[0..headEnd) are kept
  let headChars = 0;
  while (headEnd < total) {
    const cost = lines[headEnd]!.length + 1; // +1 for the '\n'
    if (headChars + cost > TOOL_RESULT_HEAD_CHARS) break;
    headChars += cost;
    headEnd++;
  }

  // Accumulate whole lines from the tail until the tail char budget is hit.
  let tailStart = total; // inclusive-from — lines[tailStart..total) are kept
  let tailChars = 0;
  while (tailStart > headEnd) {
    const cost = lines[tailStart - 1]!.length + 1;
    if (tailChars + cost > TOOL_RESULT_TAIL_CHARS) break;
    tailChars += cost;
    tailStart--;
  }

  // No usable line structure (giant single line / huge lines exhausting both
  // budgets, or nothing left hidden) → fall back to the raw character slice.
  if (headEnd === 0 || tailStart === total || tailStart <= headEnd) {
    return charSliceTrim(content);
  }

  const hiddenLines = tailStart - headEnd;
  const hiddenChars = content.length - headChars - tailChars;
  const head = lines.slice(0, headEnd).join('\n');
  const tail = lines.slice(tailStart).join('\n');

  return (
    head +
    `\n\n... [lines ${(headEnd + 1).toLocaleString('en-US')}–${tailStart.toLocaleString('en-US')} hidden: ` +
    `${hiddenLines.toLocaleString('en-US')} lines / ${hiddenChars.toLocaleString('en-US')} chars trimmed to keep ` +
    `the context window healthy. Showing lines 1–${headEnd.toLocaleString('en-US')} and ` +
    `${(tailStart + 1).toLocaleString('en-US')}–${total.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}. ` +
    `Re-read with a narrower line range (offset+limit) or grep to see the hidden section.] ...\n\n` +
    tail
  );
}
