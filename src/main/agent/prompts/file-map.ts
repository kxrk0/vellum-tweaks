/**
 * Compact workspace map for the per-turn context — so the model grounds file
 * paths without spending a discovery round-trip (`list_files`) on every fresh
 * task.
 *
 * **Budgeted by size, not by depth.** This used to emit exactly one line per
 * TOP-LEVEL directory, which spends the budget by accident of layout rather
 * than by where the code is. Measured on this repository — 1,047 files, 832 of
 * them under `src/` — that produced:
 *
 *     src/ — 832 files: main/ (419), renderer/ (340), cli/ (62), …
 *     build/ — 16 files: icons/ (8), entitlements.mac.plist, icon.icns, …
 *     bin/ — 1 files: vellum-cli.mjs
 *     media/ — 1 files: sidebar-icon.svg
 *
 * Eighty percent of the repository in one line and five numbers, while six of
 * the eleven lines described directories holding three percent of it. A model
 * looking for `src/main/tools/file-ops.ts` learned that `src/main` exists and
 * had to call `list_files` anyway, which is the round-trip this block is paid
 * ~270 tokens a turn to avoid. And the line cap was never the constraint: the
 * ceiling is 40 lines and the map used 11. The RULE was the constraint.
 *
 * So: expand directories largest-subtree-first, breadth across the whole tree,
 * until the character budget runs out. The same bytes now describe the
 * directories that actually hold the code. `file-map.test.ts` measures the
 * change as reach — the share of files sitting under a directory the map
 * actually names — rather than asserting a shape.
 */

const MAX_LINES = 40;
/**
 * Character ceiling, and the real budget. Held close to what the old shape
 * already cost on this repo (1,084 chars) so this is a REALLOCATION and not a
 * quiet increase: the volatile block is billed fresh every turn and never
 * served from a provider's prompt cache (`prompts/volatile-size.test.ts`).
 */
const MAX_CHARS = 1400;
const NAMES_PER_LINE = 6;
const ROOT_FILE_SAMPLE = 14;

interface DirNode {
  /** Repo-relative path with no trailing slash; '' for the root. */
  path: string;
  /** Files directly in this directory. */
  files: string[];
  children: Map<string, DirNode>;
  /** Files anywhere in this subtree. */
  total: number;
}

function emptyNode(path: string): DirNode {
  return { path, files: [], children: new Map(), total: 0 };
}

function insert(root: DirNode, segments: string[]): void {
  const name = segments[segments.length - 1]!;
  let node = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    let child = node.children.get(seg);
    if (!child) {
      child = emptyNode(node.path ? `${node.path}/${seg}` : seg);
      node.children.set(seg, child);
    }
    child.total++;
    node = child;
  }
  node.files.push(name);
}

/** One line describing a directory: its biggest children, then file names to fill. */
function describe(node: DirNode): string {
  const parts: string[] = [];
  const subs = [...node.children.entries()].sort((a, b) => b[1].total - a[1].total);
  for (const [name, child] of subs.slice(0, NAMES_PER_LINE)) {
    parts.push(`${name}/ (${child.total})`);
  }
  if (subs.length > NAMES_PER_LINE) parts.push(`+${subs.length - NAMES_PER_LINE} dirs`);

  const fileBudget = Math.max(0, NAMES_PER_LINE - Math.min(subs.length, NAMES_PER_LINE));
  if (fileBudget > 0 && node.files.length > 0) {
    parts.push(...node.files.slice(0, fileBudget));
    if (node.files.length > fileBudget) parts.push(`+${node.files.length - fileBudget} files`);
  } else if (node.files.length > 0) {
    parts.push(`+${node.files.length} files`);
  }
  return `${node.path}/ — ${node.total} files: ${parts.join(', ')}`;
}

export function buildFileMap(relPaths: readonly string[]): string {
  if (relPaths.length === 0) return '';

  const root = emptyNode('');
  for (const raw of relPaths) {
    const segments = raw.replace(/\\/g, '/').split('/').filter(Boolean);
    if (segments.length === 0) continue;
    root.total++;
    insert(root, segments);
  }

  const lines: string[] = [];
  let used = 0;
  const push = (line: string): boolean => {
    if (lines.length >= MAX_LINES || used + line.length + 1 > MAX_CHARS) return false;
    lines.push(line);
    used += line.length + 1;
    return true;
  };

  if (root.files.length > 0) {
    const sample = root.files.slice(0, ROOT_FILE_SAMPLE).join(', ');
    const more = root.files.length - ROOT_FILE_SAMPLE;
    push(`./ — ${sample}${more > 0 ? `, +${more} more` : ''}`);
  }

  // Largest subtree first, across the WHOLE tree rather than one level of it.
  // A directory's children only become candidates once the directory itself
  // has been described, so the map never names a path out of nowhere.
  const queue: DirNode[] = [...root.children.values()];
  let skipped = 0;
  while (queue.length > 0) {
    queue.sort((a, b) => b.total - a.total);
    const node = queue.shift()!;
    if (!push(describe(node))) {
      // Budget gone: everything still queued goes unnamed, and so does
      // everything under it.
      skipped = queue.length + 1;
      break;
    }
    for (const child of node.children.values()) {
      if (child.total > 0) queue.push(child);
    }
  }
  if (skipped > 0) lines.push(`… +${skipped} more directories`);

  return lines.join('\n');
}
