/**
 * Hunk-level staging support. The renderer holds the parsed diff and sends
 * back the exact hunk text it displays; this module wraps that hunk in the
 * minimal unified-diff envelope `git apply --cached` accepts. Pure — unit
 * tested without a repo.
 */

/** A hunk is one `@@ -a,b +c,d @@` header plus its body lines. */
export function isHunkHeader(line: string): boolean {
  return /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line);
}

/**
 * Wrap one hunk (header + body) in a file-level patch git understands.
 * `git apply` tolerates the missing index line; a/ b/ prefixes are the
 * default -p1 strip.
 */
export function buildHunkPatch(relPath: string, hunkText: string): string {
  const p = relPath.replace(/\\/g, '/');
  const body = hunkText.endsWith('\n') ? hunkText : `${hunkText}\n`;
  if (!isHunkHeader(body.split('\n', 1)[0] ?? '')) {
    throw new Error('Hunk text must start with an @@ header.');
  }
  return `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n${body}`;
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
