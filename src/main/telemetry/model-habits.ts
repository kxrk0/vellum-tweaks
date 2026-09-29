/**
 * What the harness had to repair in a model's output, counted per model.
 *
 * Every repair here already happens — agent.ts strips a `</result>` from a
 * completion, turns a typed tool call into a real one, takes a leaked
 * argument object off the screen — and each one was silent: the reader saw a
 * clean turn, and the model was never told, so it did the same thing on the
 * next turn and in the next chat. Counting them answers two questions:
 *
 *  - which models need the most repair on this machine (the model report in
 *    Settings → Providers), and
 *  - when a habit is frequent enough to be worth one sentence in that model's
 *    prompt (`habitLines`, carried by `ToolMetricsStore.hints`).
 *
 * Per model and NOT per workspace, unlike the tool counters: a format habit
 * belongs to how the model was trained, not to the repository it is in.
 */

import { REPAIR_KINDS, type ModelHabitRow, type RepairKind } from '@shared/types';

export type { RepairKind };

/** Fewer turns than this and a rate is an anecdote. */
export const MIN_TURNS_FOR_HABIT = 8;
/**
 * A habit earns its line at one turn in eight. The tool-fault gate is 30%,
 * but a fault is a call that failed; a repair is a turn the reader would
 * have seen broken, and one in eight is already every chat.
 */
export const HABIT_RATE_FOR_LINE = 0.125;

/** The sentence each habit earns, written to the model that has it. */
const HABIT_LINE: Record<RepairKind, string> = {
  'tag-wrapped-args':
    'Tool arguments are plain values: do not wrap them in XML tags like `<result>…</result>` or `</question>`.',
  'typed-tool-call':
    'Call tools through the tool-calling interface only; a tool call written as text in your reply does not run.',
  'completion-leak':
    'Finish by CALLING attempt_completion; do not write its JSON into your reply.',
  'arg-leak':
    'Never write a tool\'s arguments as JSON in your reply — call the tool instead.',
  'said-twice':
    'When you finish, put the whole answer in attempt_completion\'s `result` and write no reply text in that same message; the user sees both, so the answer appears twice.',
  'cut-off':
    'Your replies here keep hitting the output limit: write a large file in parts with replace_in_file, and keep each message shorter.',
};

export interface HabitRecord {
  turns: number;
  repairs: Partial<Record<RepairKind, number>>;
}

export type HabitFile = Record<string, HabitRecord>;

/** The habits past the gate, commonest first, as prompt lines. */
export function habitLines(record: HabitRecord | undefined): string[] {
  if (!record || record.turns < MIN_TURNS_FOR_HABIT) return [];
  return REPAIR_KINDS.map((kind) => ({ kind, rate: (record.repairs[kind] ?? 0) / record.turns }))
    .filter((h) => h.rate >= HABIT_RATE_FOR_LINE)
    .sort((a, b) => b.rate - a.rate)
    .map((h) => HABIT_LINE[h.kind]);
}


/** Every model with a record, most-used first. */
export function habitRows(file: HabitFile): ModelHabitRow[] {
  return Object.entries(file)
    .map(([model, r]) => {
      const gated = r.turns >= MIN_TURNS_FOR_HABIT;
      const repairs = REPAIR_KINDS.flatMap((kind) => {
        const count = r.repairs[kind] ?? 0;
        if (count === 0) return [];
        const rate = r.turns > 0 ? count / r.turns : 0;
        return [{ kind, count, rate, inPrompt: gated && rate >= HABIT_RATE_FOR_LINE }];
      }).sort((a, b) => b.count - a.count);
      return { model, turns: r.turns, repairs };
    })
    .sort((a, b) => b.turns - a.turns);
}

/** Keep only well-formed records from a file on disk. */
export function parseHabitFile(raw: unknown): HabitFile {
  if (!raw || typeof raw !== 'object') return {};
  const out: HabitFile = {};
  for (const [model, rec] of Object.entries(raw as Record<string, unknown>)) {
    const r = rec as { turns?: unknown; repairs?: unknown };
    if (typeof r?.turns !== 'number' || !r.repairs || typeof r.repairs !== 'object') continue;
    const repairs: HabitRecord['repairs'] = {};
    for (const kind of REPAIR_KINDS) {
      const n = (r.repairs as Record<string, unknown>)[kind];
      if (typeof n === 'number' && n > 0) repairs[kind] = n;
    }
    out[model] = { turns: r.turns, repairs };
  }
  return out;
}
