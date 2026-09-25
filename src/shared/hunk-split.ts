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

/** One body line of a hunk, with where it sits on each side of the diff. */
export interface NumberedHunkLine {
  text: string;
  kind: 'add' | 'del' | 'context';
  /** Line in the file as it is now; null for a removed line. */
  newLine: number | null;
  /** Line in the file as it was; null for an added line. */
  oldLine: number | null;
}

/**
 * Number a hunk's body from its header, the way a reviewer cites it: an
 * added or unchanged line by where it now sits, a removed one by where it
 * was. `\ No newline at end of file` belongs to the line before it and is
 * dropped.
 */
export function numberHunkLines(hunk: string): NumberedHunkLine[] {
  const [header, ...body] = hunk.split('\n');
  const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(header ?? '');
  if (!m) return [];
  let oldLine = Number(m[1]);
  let newLine = Number(m[2]);
  const out: NumberedHunkLine[] = [];
  for (const text of body) {
    if (text.startsWith('\\')) continue;
    if (text.startsWith('+')) {
      out.push({ text, kind: 'add', newLine: newLine++, oldLine: null });
    } else if (text.startsWith('-')) {
      out.push({ text, kind: 'del', newLine: null, oldLine: oldLine++ });
    } else {
      out.push({ text, kind: 'context', newLine: newLine++, oldLine: oldLine++ });
    }
  }
  return out;
}

/** One file of a multi-file unified diff. */
export interface FileDiff {
  path: string;
  added: number;
  removed: number;
  /** Raw hunk lines (@@ blocks) for this file. */
  lines: string[];
}

/**
 * Split `git diff` output by file. The Changes panel and a fleet task's diff
 * read the same format, so they read it with one function.
 */
export function splitDiffByFile(raw: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | null = null;
  for (const line of raw.split('\n')) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (m) {
      current = { path: m[2]!, added: 0, removed: 0, lines: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (/^(index |--- |\+\+\+ )/.test(line)) continue;
    current.lines.push(line);
    if (line.startsWith('+')) current.added++;
    else if (line.startsWith('-')) current.removed++;
  }
  return files;
}

/**
 * The two notes `BackgroundManager.taskDiff` writes into a task's diff text:
 * where the worktree's uncommitted changes start, and the cut when the diff
 * passed its size cap. One definition, because the review overlay splits on
 * them, and a marker spelled twice drifts.
 */
export const TASK_DIFF_UNCOMMITTED_MARKER = '\n\n# --- uncommitted changes in the worktree ---\n\n';
export const TASK_DIFF_TRUNCATED_NOTE = '\n\n[diff truncated at 200 KB]';
