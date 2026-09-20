import type { SnapshotSummary } from '@shared/types';
import { sameWorkspaceRoot, workspaceMismatchMessage } from '@shared/workspace-root';

/**
 * /undo · /redo — the coding agent's safety net (opencode parity), layered
 * on the existing per-turn SnapshotStore.
 *
 * Semantics: a snapshot is captured after EVERY assistant turn, so the
 * newest snapshot ≈ the current tree and "undo" means "restore the state
 * after the PREVIOUS turn" — timeline[pos + 1]. Before each undo the
 * current tree is captured as the redo target; those redo captures are
 * filtered out of the timeline so repeated undos keep walking backwards
 * instead of bouncing off their own checkpoints.
 *
 * A new agent turn (new newest snapshot) invalidates the walk: the state
 * resets and the redo stack drops — linear history, no branches.
 */

interface UndoState {
  chatId: string;
  /** Newest non-redo snapshot id at the time the walk started. */
  baseline: string | null;
  /** How many undos deep we are (0 = at the tip). */
  pos: number;
  redoStack: string[];
  redoIds: Set<string>;
}

let state: UndoState | null = null;

/** Test hook — a fresh module state between cases. */
export function resetUndoState(): void {
  state = null;
}

async function timeline(chatId: string): Promise<SnapshotSummary[]> {
  const snaps = await window.api.snapshots.list(chatId);
  const redoIds = state?.chatId === chatId ? state.redoIds : null;
  return snaps
    .filter((s) => !redoIds?.has(s.id))
    .sort((a, b) => b.ts - a.ts);
}

function ensureState(chatId: string, baseline: string | null): UndoState {
  if (!state || state.chatId !== chatId || state.baseline !== baseline) {
    state = { chatId, baseline, pos: 0, redoStack: [], redoIds: new Set() };
  }
  return state;
}

/**
 * A snapshot is a set of relative paths; the root they resolve against is
 * whatever folder is bound when the restore runs. Undo is keyed by CHAT and
 * the root by the WINDOW, so opening another project leaves this chat's undo
 * aimed at a repository it knows nothing about. `SnapshotStore.restore`
 * refuses that, and so must this: the redo capture happens BEFORE the restore,
 * and without this check it would write the other project's whole tree into
 * this chat's timeline on its way to an error.
 */
async function assertSnapshotBelongsHere(snap: SnapshotSummary | null): Promise<void> {
  const root = snap?.workspaceRoot;
  if (!root) return; // Captured before the root was recorded — main decides.
  const current = await window.api.workspace.getCurrent();
  if (current && sameWorkspaceRoot(root, current)) return;
  throw new Error(workspaceMismatchMessage(root, current));
}

export type UndoResult =
  /** `failed` is the count of paths whose blob was here and whose write the
   *  workspace refused — a partial rewind. Reported beside `restored`
   *  because a tree half-way between two turns must not read as a clean
   *  undo; `main.log` names the files. */
  | { ok: true; restored: number; failed: number; depth: number }
  | { ok: false; reason: 'nothing-to-undo' | 'nothing-to-redo' };

export async function undoOnce(chatId: string): Promise<UndoResult> {
  const line = await timeline(chatId);
  const s = ensureState(chatId, line[0]?.id ?? null);
  const target = line[s.pos + 1];
  if (!target) return { ok: false, reason: 'nothing-to-undo' };
  await assertSnapshotBelongsHere(target);
  // Capture the CURRENT tree first — the redo target. Registered as a redo
  // id so the next timeline read skips it.
  const redo = await window.api.snapshots.capture(chatId);
  s.redoIds.add(redo.id);
  s.redoStack.push(redo.id);
  const { restored, failed } = await window.api.snapshots.restore(target.id);
  s.pos += 1;
  return { ok: true, restored, failed, depth: s.pos };
}

export async function redoOnce(chatId: string): Promise<UndoResult> {
  if (!state || state.chatId !== chatId || state.redoStack.length === 0) {
    return { ok: false, reason: 'nothing-to-redo' };
  }
  const id = state.redoStack[state.redoStack.length - 1]!;
  await assertSnapshotBelongsHere(await window.api.snapshots.get(id));
  state.redoStack.pop();
  const { restored, failed } = await window.api.snapshots.restore(id);
  state.pos = Math.max(0, state.pos - 1);
  return { ok: true, restored, failed, depth: state.pos };
}
