import type { Tool } from './types';

/**
 * Which tools a model sees this turn.
 *
 * A long tool list is not free: every definition competes for attention, and
 * smaller models answer by picking a plausible-sounding wrong tool or by
 * inventing a name. Cursor exposes ~15; we had 116. Under a budget the loop
 * offers a core set that can carry any coding task on its own, and the model
 * pulls anything else in by name through `request_tool`.
 *
 * Order matters: earlier entries survive a tighter budget.
 */
export const CORE_TOOL_ORDER: readonly string[] = [
  // Terminal tools first — without them a turn cannot end properly.
  'attempt_completion',
  'ask_followup_question',
  // Read the world.
  'read_file',
  'list_files',
  'search_files',
  // Change it.
  'replace_in_file',
  'write_to_file',
  'multi_edit_file',
  // Run and check.
  'execute_command',
  'get_diagnostics',
  // Structure a longer job.
  'update_plan',
  // Reach for the rest.
  'request_tool',
  // Version control awareness — cheap, constantly wanted.
  'git_status',
  'git_diff',
];

export interface BudgetedTools {
  tools: Tool[];
  /** Names left out of this turn's set — offered through request_tool. */
  withheld: string[];
}

/**
 * @param all       every tool the mode allows
 * @param budget    how many definitions to expose (Infinity = no budgeting)
 * @param requested names the model asked for with `request_tool` this session
 */
export function selectToolsForBudget(
  all: readonly Tool[],
  budget: number,
  requested: ReadonlySet<string> = new Set()
): BudgetedTools {
  if (!Number.isFinite(budget) || budget >= all.length) {
    return { tools: [...all], withheld: [] };
  }
  const byName = new Map(all.map((t) => [t.definition.name, t]));
  const picked: Tool[] = [];
  const pickedNames = new Set<string>();
  const take = (name: string): void => {
    const tool = byName.get(name);
    if (!tool || pickedNames.has(name)) return;
    picked.push(tool);
    pickedNames.add(name);
  };

  // Anything the model explicitly asked for outranks the core list — it has
  // already told us what this task needs.
  for (const name of requested) take(name);
  for (const name of CORE_TOOL_ORDER) {
    if (picked.length >= budget) break;
    take(name);
  }
  // Fill any remaining slots in the mode's own order, so a mode that adds
  // specialist tools (design, debug) still surfaces them when there is room.
  for (const tool of all) {
    if (picked.length >= budget) break;
    take(tool.definition.name);
  }

  const withheld = all
    .map((t) => t.definition.name)
    .filter((name) => !pickedNames.has(name));
  return { tools: picked, withheld };
}
