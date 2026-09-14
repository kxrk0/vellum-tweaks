import type { RunStep } from './run-present';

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

/**
 * The live view, in order.
 *
 * The trail keeps every step it holds; the slot keeps only the newest of its
 * own. What matters is that the slot stays WHERE IT HAPPENED: rendering it
 * after every line put a thought, or a write, below reads that came after it
 * — the run said one thing and the order said another (user report
 * 2026-09-14). So the lines split around it: those before the current slot
 * step stay above, those after stay below.
 */
export function splitLive(
  steps: readonly RunStep[],
  flowOf: (step: RunStep) => StepFlow
): { before: RunStep[]; slot: RunStep | null; after: RunStep[] } {
  let slotIndex = -1;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (flowOf(steps[i]!) === 'slot') { slotIndex = i; break; }
  }
  const before: RunStep[] = [];
  const after: RunStep[] = [];
  steps.forEach((step, i) => {
    if (i === slotIndex || flowOf(step) !== 'line') return;
    (slotIndex === -1 || i < slotIndex ? before : after).push(step);
  });
  return { before, slot: slotIndex === -1 ? null : steps[slotIndex]!, after };
}
