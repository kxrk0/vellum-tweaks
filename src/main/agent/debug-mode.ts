/**
 * Debug mode's one harness rule, and the text it is built on.
 *
 * The protocol (modes.ts) has the agent add temporary logging to decide
 * between its hypotheses, every line of it carrying DEBUG_MARKER, and take it
 * all out before it finishes. The taking-out is the step a model skips: the
 * bug is fixed, the answer is written, and four `console.error` lines ship
 * with it. So the end of a debug turn is checked — the files this run wrote
 * are read back for the marker, and a turn that left any gets them handed
 * back once, by path and line, the way an unfinished plan is.
 */

/** The marker every instrumentation line carries, in a comment on that line. */
export const DEBUG_MARKER = 'vellum-debug';

/** Lines past this in one file are counted, not listed. */
const MAX_LINES_SHOWN = 6;
/** Files past this are counted, not listed. */
const MAX_FILES_SHOWN = 8;

/** 1-based line numbers in `content` that carry the marker. */
export function instrumentationLines(content: string): number[] {
  const out: number[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) if (lines[i]!.includes(DEBUG_MARKER)) out.push(i + 1);
  return out;
}

export interface LeftInstrumentation {
  path: string;
  lines: number[];
}

/** The nudge for a debug turn that ended with instrumentation still in. */
export function buildInstrumentationNudge(left: readonly LeftInstrumentation[]): string {
  const total = left.reduce((n, f) => n + f.lines.length, 0);
  const shown = left.slice(0, MAX_FILES_SHOWN).map((f) => {
    const head = f.lines.slice(0, MAX_LINES_SHOWN).join(', ');
    const more = f.lines.length > MAX_LINES_SHOWN ? ` and ${f.lines.length - MAX_LINES_SHOWN} more` : '';
    return `- ${f.path}: line${f.lines.length === 1 ? '' : 's'} ${head}${more}`;
  });
  if (left.length > MAX_FILES_SHOWN) shown.push(`- and ${left.length - MAX_FILES_SHOWN} more file(s)`);
  return [
    `[debug] You finished with ${total} line${total === 1 ? '' : 's'} of instrumentation still in (marked ${DEBUG_MARKER}):`,
    ...shown,
    `Remove every one of them — keep the fix — then search for ${DEBUG_MARKER} to confirm none is left, and finish again, in the language the user writes in.`,
  ].join('\n');
}
