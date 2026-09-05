import { FileText, FilePlus2, Pencil, Search, FolderTree, Terminal, Camera, Layers, ListTodo, Wrench } from 'lucide-react';
import type { ToolCallView } from '@/stores/chat';
import { runClass, RUN_CLASS_ORDER, type RunClass } from '@/lib/explore-tools';
import { pluralKey, type TranslationKey } from '@/i18n';
import { parseDiffPreview, countDiff } from '@/components/chat/diff-preview';

/**
 * The sentence a stretch of work is: "Ran 2 commands (1 failed), read 3
 * files, created 1 file". Shared by the transcript's stretch line and the
 * rail's Inspect header so the two never disagree about what happened.
 */

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

const RUN_KEY: Record<RunClass, 'run.plan' | 'run.command' | 'run.read' | 'run.search' | 'run.list' | 'run.create' | 'run.edit' | 'run.shot' | 'run.agent' | 'run.other'> = {
  plan: 'run.plan',
  command: 'run.command',
  read: 'run.read',
  search: 'run.search',
  list: 'run.list',
  create: 'run.create',
  edit: 'run.edit',
  shot: 'run.shot',
  agent: 'run.agent',
  other: 'run.other',
};

/** The mark a class of work carries — the row's icon when nothing is in flight. */
export const RUN_CLASS_ICON: Record<RunClass, typeof FileText> = {
  plan: ListTodo,
  command: Terminal,
  read: FileText,
  search: Search,
  list: FolderTree,
  create: FilePlus2,
  edit: Pencil,
  shot: Camera,
  agent: Layers,
  other: Wrench,
};

export function pathOf(tool: ToolCallView): string | null {
  const p = tool.finalInput?.['path'];
  return typeof p === 'string' && p ? p : null;
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** The distinct files a class of write touched — three writes to one file are one file. */
function distinctPaths(tools: ToolCallView[], cls: RunClass): string[] {
  const out: string[] = [];
  for (const t of tools) {
    if (runClass(t.name) !== cls || t.isError || t.status === 'error') continue;
    const p = pathOf(t);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

const NAMED_CLASSES: Partial<Record<RunClass, 'explore.created' | 'explore.edited'>> = {
  create: 'explore.created',
  edit: 'explore.edited',
};
const MAX_NAMED_FILES = 2;

/** The sentence capitalises its own head; a label inside it starts low. */
const lowerHead = (w: string): string => w.charAt(0).toLowerCase() + w.slice(1);

export function summarizeRun(tools: ToolCallView[], tt: Translate): string {
  if (tools.length === 0) return tt('run.thinking');
  const counts: Partial<Record<RunClass, number>> = {};
  const failed: Partial<Record<RunClass, number>> = {};
  for (const t of tools) {
    const c = runClass(t.name);
    counts[c] = (counts[c] ?? 0) + 1;
    if (t.isError || t.status === 'error') failed[c] = (failed[c] ?? 0) + 1;
  }
  const line = RUN_CLASS_ORDER.filter((c) => counts[c])
    .map((c) => {
      const f = failed[c] ?? 0;
      const named = NAMED_CLASSES[c];
      let part: string;
      if (named) {
        // A write is about its file: "Created index.html", not "created 3
        // files" for three attempts at one file. Two names fit a line.
        const paths = distinctPaths(tools, c);
        const n = Math.max(paths.length, f > 0 ? 1 : 0);
        part =
          paths.length > 0 && paths.length <= MAX_NAMED_FILES
            ? `${lowerHead(tt(named))} ${paths.map(baseName).join(', ')}`
            : tt(pluralKey(RUN_KEY[c], Math.max(n, 1)), { count: Math.max(n, 1) });
      } else {
        const n = counts[c]!;
        part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      }
      return f > 0 ? `${part} (${tt(pluralKey('run.failed', f), { count: f })})` : part;
    })
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The lines every successful write in a stretch added and removed. */
export function diffStatOf(tools: ToolCallView[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const t of tools) {
    if ((t.name !== 'write_to_file' && t.name !== 'replace_in_file') || t.isError || t.status === 'error') continue;
    const d = countDiff(parseDiffPreview(t.name, t.finalInput, t.partialJson).lines);
    added += d.added;
    removed += d.removed;
  }
  return { added, removed };
}

/** "exit 1" of the first failed command in a stretch, if any said one. */
export function exitCodeOf(tools: ToolCallView[]): string | null {
  for (const t of tools) {
    if (!(t.isError || t.status === 'error')) continue;
    const m = /exited with code (\d+)/.exec(t.result ?? '');
    if (m) return `exit ${m[1]}`;
  }
  return null;
}

/** The class that dominates a stretch — writes over reads, since a write is what the reader looks for. */
export function dominantClass(tools: ToolCallView[]): RunClass {
  const counts: Partial<Record<RunClass, number>> = {};
  for (const t of tools) {
    const c = runClass(t.name);
    counts[c] = (counts[c] ?? 0) + 1;
  }
  const weight: Partial<Record<RunClass, number>> = { create: 3, edit: 3, command: 2, agent: 2, plan: 1 };
  let best: RunClass = 'other';
  let bestScore = -1;
  for (const c of RUN_CLASS_ORDER) {
    const n = counts[c];
    if (!n) continue;
    const score = n * (weight[c] ?? 1);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}
