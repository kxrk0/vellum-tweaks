/**
 * Anchors for raw unified-diff text — which file and which line a rendered
 * diff row actually belongs to. The review surfaces show `git diff HEAD`
 * output as plain lines; to hang a comment off a line the reviewer clicked,
 * that line has to name a location the agent can act on.
 *
 * Pure: takes the same lines the renderer draws, returns one anchor each.
 */

export interface DiffLineAnchor {
  /** Repo-relative path, '' for lines before the first file header. */
  file: string;
  /** 1-based line in the NEW file; null on removed lines. */
  newLine: number | null;
  /** 1-based line in the OLD file; null on added lines. */
  oldLine: number | null;
  /** Meta rows (diff/index/@@/+++ headers) can't carry a comment. */
  commentable: boolean;
}

const FILE_HEADER = /^diff --git a\/(.+?) b\/(.+)$/;
const NEW_PATH = /^\+\+\+ b\/(.+)$/;
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function anchorDiffLines(lines: readonly string[]): DiffLineAnchor[] {
  const out: DiffLineAnchor[] = [];
  let file = '';
  let oldNo = 0;
  let newNo = 0;
  const meta = (): DiffLineAnchor => ({ file, newLine: null, oldLine: null, commentable: false });

  for (const line of lines) {
    const fileHeader = FILE_HEADER.exec(line);
    if (fileHeader) {
      file = fileHeader[2]!;
      oldNo = 0;
      newNo = 0;
      out.push(meta());
      continue;
    }
    // Header rows also start with +/-, so they must be recognised BEFORE the
    // add/del branch — but only outside a hunk, where a real content line can
    // legitimately read `--- some comment`.
    const inHunk = newNo > 0 || oldNo > 0;
    if (!inHunk) {
      const newPath = NEW_PATH.exec(line);
      if (newPath) {
        // `+++ b/path` is authoritative for the post-image name (it survives a
        // rename where the `diff --git` line already told us, and it's the only
        // header some tools emit).
        file = newPath[1]!;
        out.push(meta());
        continue;
      }
      if (/^(--- |\+\+\+ |index |new file|deleted file|similarity |rename |old mode|new mode|Binary )/.test(line)) {
        out.push(meta());
        continue;
      }
    }
    const hunk = HUNK.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      out.push(meta());
      continue;
    }
    if (line.startsWith('+')) {
      out.push({ file, newLine: newNo, oldLine: null, commentable: file !== '' });
      newNo++;
      continue;
    }
    if (line.startsWith('-')) {
      out.push({ file, newLine: null, oldLine: oldNo, commentable: file !== '' });
      oldNo++;
      continue;
    }
    if (line.startsWith('\\')) {
      // "\ No newline at end of file" — belongs to the previous row.
      out.push(meta());
      continue;
    }
    // Context line (leading space, or an empty trailing line inside a hunk).
    out.push({
      file,
      newLine: inHunk ? newNo : null,
      oldLine: inHunk ? oldNo : null,
      commentable: inHunk && file !== ''
    });
    if (inHunk) {
      oldNo++;
      newNo++;
    }
  }
  return out;
}

/** Stable identity for a commented line — survives a diff refresh. */
export function anchorKey(anchor: DiffLineAnchor): string {
  if (anchor.newLine !== null) return `${anchor.file}:+${anchor.newLine}`;
  if (anchor.oldLine !== null) return `${anchor.file}:-${anchor.oldLine}`;
  return `${anchor.file}:?`;
}

/** How a comment addresses its line in the message sent to the agent. */
export function anchorLabel(anchor: DiffLineAnchor): string {
  const line = anchor.newLine ?? anchor.oldLine;
  return line === null ? anchor.file : `${anchor.file}:${line}`;
}
