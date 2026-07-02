/**
 * Compact workspace map for the system prompt — one line per top-level
 * directory summarising its immediate children, so the model grounds file
 * paths without a discovery round-trip (list_files / get_workspace_tree call)
 * on every fresh task.
 *
 * Token-bounded by construction: line count and per-line name samples are
 * capped, everything else collapses into counts.
 */

const MAX_LINES = 40;
const NAMES_PER_LINE = 6;
const ROOT_FILE_SAMPLE = 14;

interface DirNode {
  files: string[];
  /** child dir name → file count in that whole subtree */
  subCounts: Map<string, number>;
  total: number;
}

export function buildFileMap(relPaths: readonly string[]): string {
  if (relPaths.length === 0) return '';

  const rootFiles: string[] = [];
  const dirs = new Map<string, DirNode>();

  for (const raw of relPaths) {
    const p = raw.replace(/\\/g, '/');
    const slash = p.indexOf('/');
    if (slash === -1) {
      rootFiles.push(p);
      continue;
    }
    const top = p.slice(0, slash);
    const rest = p.slice(slash + 1);
    let node = dirs.get(top);
    if (!node) {
      node = { files: [], subCounts: new Map(), total: 0 };
      dirs.set(top, node);
    }
    node.total++;
    const nextSlash = rest.indexOf('/');
    if (nextSlash === -1) {
      node.files.push(rest);
    } else {
      const sub = rest.slice(0, nextSlash);
      node.subCounts.set(sub, (node.subCounts.get(sub) ?? 0) + 1);
    }
  }

  const lines: string[] = [];
  if (rootFiles.length > 0) {
    const sample = rootFiles.slice(0, ROOT_FILE_SAMPLE).join(', ');
    const more = rootFiles.length - ROOT_FILE_SAMPLE;
    lines.push(`./ — ${sample}${more > 0 ? `, +${more} more` : ''}`);
  }

  // Biggest directories first — they're where the code actually lives.
  const sorted = [...dirs.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [name, node] of sorted) {
    if (lines.length >= MAX_LINES) {
      lines.push(`… +${sorted.length - (lines.length - (rootFiles.length > 0 ? 1 : 0))} more directories`);
      break;
    }
    const parts: string[] = [];
    const subs = [...node.subCounts.entries()].sort((a, b) => b[1] - a[1]);
    for (const [sub, count] of subs.slice(0, NAMES_PER_LINE)) {
      parts.push(`${sub}/ (${count})`);
    }
    if (subs.length > NAMES_PER_LINE) parts.push(`+${subs.length - NAMES_PER_LINE} dirs`);
    const fileBudget = Math.max(0, NAMES_PER_LINE - Math.min(subs.length, NAMES_PER_LINE));
    if (fileBudget > 0 && node.files.length > 0) {
      parts.push(...node.files.slice(0, fileBudget));
      if (node.files.length > fileBudget) parts.push(`+${node.files.length - fileBudget} files`);
    } else if (node.files.length > 0) {
      parts.push(`+${node.files.length} files`);
    }
    lines.push(`${name}/ — ${node.total} files: ${parts.join(', ')}`);
  }

  return lines.join('\n');
}
