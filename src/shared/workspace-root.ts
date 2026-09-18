/**
 * Two roots, one question: are these the same folder?
 *
 * A snapshot's manifest holds RELATIVE paths, so restoring it resolves every
 * one against whatever root is bound at that moment. Undo is keyed by CHAT,
 * the root is keyed by the WINDOW, and the two disagree the moment a second
 * project is opened with Ctrl+Shift+W — that path moves the root and leaves
 * the transcript, and `activeChatId`, where they were. The guard in
 * `SnapshotStore.restore` and the pre-check in the renderer's `undoOnce` both
 * compare through here so the two answers cannot drift apart.
 */
export function sameWorkspaceRoot(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/[\\/]+/g, '/').replace(/\/+$/, '');
  const na = norm(a);
  const nb = norm(b);
  if (na === nb) return true;
  // Case folding is a Windows fact, not a universal one: `/a` and `/A` are two
  // directories on Linux. A drive letter is what says which world we are in.
  const isWindows = /^[a-zA-Z]:/.test(na) && /^[a-zA-Z]:/.test(nb);
  return isWindows && na.toLowerCase() === nb.toLowerCase();
}

/** The one sentence both the main guard and the renderer pre-check refuse with. */
export function workspaceMismatchMessage(
  snapshotRoot: string,
  currentRoot: string | null
): string {
  return (
    `This snapshot belongs to ${snapshotRoot}, but the open folder is ` +
    `${currentRoot ?? 'none'}. Reopen that folder to undo there.`
  );
}
