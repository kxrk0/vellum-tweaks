/**
 * diff-split — slice one raw `git diff` output into per-file blocks so the
 * intent-grouped review can show each group's hunks without a second model
 * call. The b-side path is the key (matches intent-grouper's diffFileList).
 */

export interface FileDiffBlock {
  path: string;
  /** The full block: `diff --git` header through the last hunk line. */
  text: string;
  added: number;
  removed: number;
}

export function splitDiffByFile(raw: string): Map<string, FileDiffBlock> {
  const blocks = new Map<string, FileDiffBlock>();
  if (!raw.trim()) return blocks;

  const lines = raw.split('\n');
  let current: FileDiffBlock | null = null;
  let buf: string[] = [];

  const flush = (): void => {
    if (!current) return;
    current.text = buf.join('\n');
    blocks.set(current.path, current);
    current = null;
    buf = [];
  };

  for (const line of lines) {
    const m = /^diff --git a\/.+? b\/(.+)$/.exec(line);
    if (m && m[1]) {
      flush();
      current = { path: m[1], text: '', added: 0, removed: 0 };
      buf = [line];
      continue;
    }
    if (!current) continue;
    buf.push(line);
    if (line.startsWith('+') && !line.startsWith('+++')) current.added++;
    else if (line.startsWith('-') && !line.startsWith('---')) current.removed++;
  }
  flush();
  return blocks;
}

/** Join the blocks for a set of paths back into one renderable diff. */
export function diffForFiles(blocks: Map<string, FileDiffBlock>, paths: string[]): string {
  return paths
    .map((p) => blocks.get(p)?.text)
    .filter((t): t is string => Boolean(t))
    .join('\n');
}

export function statsForFiles(
  blocks: Map<string, FileDiffBlock>,
  paths: string[]
): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const p of paths) {
    const b = blocks.get(p);
    if (b) {
      added += b.added;
      removed += b.removed;
    }
  }
  return { added, removed };
}
