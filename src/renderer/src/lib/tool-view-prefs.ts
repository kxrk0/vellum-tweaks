/**
 * Tool-card view preferences — opencode's toolDefaultOpen policy, user-set.
 * Two booleans decide which tool bodies start expanded: shell output
 * (execute_command / open_terminal) and file diffs (write/replace/multi-edit).
 * Everything else always starts collapsed; errors auto-expand regardless.
 *
 * Stored under the vellum: localStorage prefix so the Settings export/import
 * bundle picks them up. Read at card mount — an in-flight timeline doesn't
 * retroactively reflow when the toggle flips, new cards simply follow it.
 */

import { lsGet, lsSet } from '@/stores/chat';

const SHELL_KEY = 'vellum:tool-auto-expand-shell';
const DIFFS_KEY = 'vellum:tool-auto-expand-diffs';

export function autoExpandShell(): boolean {
  return lsGet(SHELL_KEY) === '1';
}

export function setAutoExpandShell(v: boolean): void {
  lsSet(SHELL_KEY, v ? '1' : '0');
}

export function autoExpandDiffs(): boolean {
  return lsGet(DIFFS_KEY) === '1';
}

export function setAutoExpandDiffs(v: boolean): void {
  lsSet(DIFFS_KEY, v ? '1' : '0');
}

/** Tools whose body is a terminal transcript. */
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['execute_command', 'open_terminal']);

/** Tools whose card carries an inline before/after diff. */
export const DIFF_TOOLS: ReadonlySet<string> = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
]);
