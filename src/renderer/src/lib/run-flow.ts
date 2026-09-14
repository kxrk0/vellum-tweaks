/**
 * How a step enters the live run.
 *
 * Not every step is the same kind of event, and the register treated them as
 * if they were: every call appended a line, so a turn that read four files,
 * wrote three and ran two commands grew the page by nine rows while you
 * watched, and the whole thing moved under the eye.
 *
 * Two behaviours, decided by what the tool IS (user call 2026-09-14):
 *
 *   line  — the step accumulates. Reading, searching, fetching the web,
 *           looking at the page: these are a trail. Each one is worth keeping
 *           in view because the NEXT one only makes sense after it, and none
 *           of them changed anything.
 *   slot  — the step replaces. Writing, running a command, planning,
 *           delegating: one at a time, in one place, the old wording fading
 *           out and the new one fading in. What matters live is what the
 *           agent is doing NOW, not the six edits it already landed — and
 *           those are exactly the steps that come with a diff stat the reader
 *           will want as a list afterwards, not as a wall during.
 *
 * The distinction is only about the LIVE view. Once the turn settles the run
 * renders every step as a line, in order: a calm progression must not cost
 * the record of what happened.
 */

export type StepFlow = 'line' | 'slot';

/** Tools that leave a trail: they observe and change nothing. */
const LINE_TOOLS = new Set([
  // Read the world.
  'read_file',
  'list_files',
  'search_files',
  'search_code',
  // Reach outside it.
  'web_search',
  'web_fetch_markdown',
  // See what was built.
  'take_screenshot',
  'browser',
]);

/**
 * An unknown name — an MCP tool, a plugin's — takes the trail. A tool nobody
 * classified is more likely to be a read than a write, and the failure modes
 * are not symmetric: a write shown as a line is noise, a read that replaces
 * the previous one erases the trail it was supposed to leave.
 */
export function stepFlow(toolName: string): StepFlow {
  return LINE_TOOLS.has(toolName) ? 'line' : 'slot';
}
