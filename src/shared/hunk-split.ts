/**
 * Unified-diff hunk splitting — shared between main (patch envelopes for
 * `git apply --cached`) and the renderer (per-hunk stage buttons in the
 * Changes panel). Pure string work, no side effects.
 */

/** A hunk is one `@@ -a,b +c,d @@` header plus its body lines. */
export function isHunkHeader(line: string): boolean {
  return /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line);
}

/** Split a single file's diff-body lines into hunks (header-anchored). */
export function splitHunks(lines: readonly string[]): string[] {
  const hunks: string[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (isHunkHeader(line)) {
      if (current) hunks.push(current.join('\n'));
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) hunks.push(current.join('\n'));
  return hunks;
}
