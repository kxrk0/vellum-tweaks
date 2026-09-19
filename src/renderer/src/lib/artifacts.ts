import type { ToolCallView } from '@/stores/chat';

/**
 * What this conversation produced, as a list of named things.
 *
 * The pieces already exist and are scattered: an agent-written `.html` goes to
 * the Preview tab, a plan goes to `PlanDock`, and a written `.md` goes
 * nowhere at all — it scrolls away in the transcript with every other tool
 * row. This is the one derivation they can share, so a tab strip can show
 * `index.html`, `Task` and `Implementation Plan` side by side.
 *
 * Derived, never stored. The transcript is the record; a second copy of it
 * would be one more thing to keep in step.
 */

export type ArtifactKind = 'page' | 'plan' | 'document';

export interface Artifact {
  /** Stable across re-writes: the path, or `plan` for the task list. */
  id: string;
  kind: ArtifactKind;
  /** What the tab says. */
  title: string;
  /** Workspace-relative path. Absent for the plan, which is not a file. */
  path?: string;
  /** How many writes landed on it in this conversation. */
  writes: number;
}

/**
 * Write tools, current and retired.
 *
 * The same set `PreviewWatcher` walks, for the same reason: an archived
 * transcript replays through these names and a conversation from before a tool
 * was renamed still produced the file it produced.
 */
const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'write_file',
]);

/** Last path segment. */
function basename(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

function kindOf(path: string): ArtifactKind | null {
  if (/\.html?$/i.test(path)) return 'page';
  if (/\.(?:md|markdown)$/i.test(path)) return 'document';
  return null;
}

/**
 * The artifacts a conversation has produced, in the order they first appeared.
 *
 * Order is first appearance and not recency on purpose: a strip that reorders
 * itself while the agent re-edits a file moves the tab out from under whoever
 * is reading it. The CONTENT is always the latest write; only the position is
 * fixed.
 *
 * `Object.values` on the tool-call record walks insertion order, which is
 * conversation order for a live session and for a replayed one alike —
 * `createdAt` is absent on replayed cards and cannot be used for this.
 */
export function artifactsFrom(calls: Record<string, ToolCallView>): Artifact[] {
  const byId = new Map<string, Artifact>();

  for (const call of Object.values(calls)) {
    if (call.status !== 'success' || call.isError) continue;

    if (call.name === 'update_plan') {
      const steps = call.finalInput?.['steps'];
      if (!Array.isArray(steps) || steps.length === 0) continue;
      const seen = byId.get('plan');
      if (seen) seen.writes += 1;
      else byId.set('plan', { id: 'plan', kind: 'plan', title: 'Task', writes: 1 });
      continue;
    }

    if (!WRITE_TOOLS.has(call.name)) continue;
    const path = call.finalInput?.['path'];
    if (typeof path !== 'string' || !path) continue;
    const kind = kindOf(path);
    if (!kind) continue;

    const seen = byId.get(path);
    if (seen) seen.writes += 1;
    else byId.set(path, { id: path, kind, title: basename(path), path, writes: 1 });
  }

  return [...byId.values()];
}

/** Whether there is anything worth opening a panel for. */
export function hasArtifacts(calls: Record<string, ToolCallView>): boolean {
  return artifactsFrom(calls).length > 0;
}
