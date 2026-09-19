import type { ToolCallView } from '@/stores/chat';
import { runClass, RUN_CLASS_ORDER, type RunClass } from '@/lib/explore-tools';
import { pluralKey, type TranslationKey } from '@/i18n';
import { diffMetaOf } from '@/components/chat/diff-preview';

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
export function pathOf(tool: ToolCallView): string | null {
  const p = tool.finalInput?.['path'];
  return typeof p === 'string' && p ? p : null;
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** The distinct targets a class of work touched — three passes over one file
 *  are one file, whether or not the passes succeeded: "Edited card.css
 *  (3 failed)" is the loop, and it is the thing worth reading. A call with no
 *  target counts on its own, since it cannot be shown to be the same as
 *  anything. */
function distinctTargets(tools: ToolCallView[], cls: RunClass): { paths: string[]; loose: number } {
  // A Set, not `paths.includes`: the sentence is rebuilt whenever the stretch
  // moves, and a scan inside a scan made that quadratic in the number of
  // calls — exactly the shape a long turn has.
  const seen = new Set<string>();
  const paths: string[] = [];
  let loose = 0;
  for (const t of tools) {
    if (runClass(t.name) !== cls) continue;
    const p = pathOf(t);
    if (!p) {
      loose += 1;
      continue;
    }
    if (seen.has(p)) continue;
    seen.add(p);
    paths.push(p);
  }
  return { paths, loose };
}

/**
 * What a tool outside the classes is CALLED in a sentence.
 *
 * "called design_audit, design_contrast" names two identifiers; the reader
 * wants the work. Only tools this build knows are renamed — anything else
 * keeps its own name, because an invented description of an unknown tool is
 * worse than its id.
 */
const TOOL_PHRASES: Record<string, string> = {
  design_audit: 'audited the design',
  design_contrast: 'measured contrast',
  design_direction: 'derived a direction',
  design_search: 'searched the design corpus',
  design_system: 'compiled the design system',
};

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
      const { paths, loose } = distinctTargets(tools, c);
      let part: string;
      if (named) {
        // A write is about its file: "Created index.html", not "created 3
        // files" for three attempts at one file. Two names fit a line.
        part =
          paths.length > 0 && paths.length <= MAX_NAMED_FILES && loose === 0
            ? `${lowerHead(tt(named))} ${paths.map(baseName).join(', ')}`
            : tt(pluralKey(RUN_KEY[c], Math.max(paths.length + loose, 1)), {
                count: Math.max(paths.length + loose, 1),
              });
      } else if (c === 'read' || c === 'list') {
        // These count FILES, not calls. "Read 6 files" for six passes over one
        // file is not a summary, it is a miscount — and now that the sentence
        // is all a folded run shows, a miscount is all the reader gets.
        const n = paths.length + loose || counts[c]!;
        part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      } else if (c === 'other') {
        // "1 other call" names nothing. Whatever fell outside the classes is
        // still a tool with a name, and the name is the only thing that makes
        // the row worth reading — an MCP tool, a plugin's, a new one the
        // classifier has not learned yet.
        const names: string[] = [];
        let allPhrased = true;
        for (const t of tools) {
          if (runClass(t.name) !== 'other') continue;
          const phrase = TOOL_PHRASES[t.name];
          if (!phrase) allPhrased = false;
          const label = phrase ?? t.name;
          if (!names.includes(label)) names.push(label);
        }
        const n = counts[c]!;
        part =
          names.length === 0 || names.length > MAX_NAMED_FILES
            ? tt(pluralKey(RUN_KEY[c], n), { count: n })
            : allPhrased
              ? names.join(', ')
              : tt('run.called', { names: names.join(', ') });
      } else {
        // A command is an event, not a target: two runs of `npm test` are two.
        const n = counts[c]!;
        part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      }
      return f > 0 ? `${part} (${tt(pluralKey('run.failed', f), { count: f })})` : part;
    })
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * What rides at the end of a step's line: its diff stat, its exit code, or
 * nothing.
 *
 * A diff stat comes back as two numbers rather than one string. It used to be
 * `+0 −7` in a single span with `tone: 'add'`, and `.vlm-run-meta.is-add` is
 * `var(--success)` — so the removal count was painted green (user screenshot,
 * 2026-09-19). The caller draws them apart.
 */
export type StepMeta =
  | { tone: 'fail' | 'plain'; text: string }
  | { tone: 'diff'; added: number; removed: number };

export function stepMetaOf(tool: ToolCallView): StepMeta | null {
  if (tool.isError || tool.status === 'error') {
    const code = /exited with code (\d+)/.exec(tool.result ?? '');
    return { text: code ? `exit ${code[1]}` : 'failed', tone: 'fail' };
  }
  if (tool.name === 'write_to_file' || tool.name === 'replace_in_file') {
    const d = diffMetaOf(tool);
    if (d && (d.added || d.removed)) return { tone: 'diff', added: d.added, removed: d.removed };
  }
  if (tool.name === 'execute_command' && tool.result !== undefined) return { text: 'exit 0', tone: 'plain' };
  return null;
}

/** The inspect key of a thinking member — its index in the stretch, since it has no id. */
export function thinkingKey(index: number): string {
  return `t${index}`;
}
