import { FileText, FilePlus2, Pencil, Search, FolderTree, Terminal, Camera, Layers, ListTodo, Wrench } from 'lucide-react';
import type { ToolCallView } from '@/stores/chat';
import { runClass, RUN_CLASS_ORDER, type RunClass } from '@/lib/explore-tools';
import { pluralKey, type TranslationKey } from '@/i18n';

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
      const n = counts[c]!;
      const f = failed[c] ?? 0;
      const part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      return f > 0 ? `${part} (${tt(pluralKey('run.failed', f), { count: f })})` : part;
    })
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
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
