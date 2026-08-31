import { create } from 'zustand';
import type { GitStatusSummary, GitFileStatus } from '@shared/types';

// ============================================================
// Store
// ============================================================

interface GitState {
  status: GitStatusSummary | null;
  /**
   * True once a status result has arrived, whatever it said.
   *
   * `status: null` means two different things — "not polled yet" and "polled,
   * and this folder is not a repository" — and the Changes panel has to tell
   * them apart. Without this it either flashed a wrong empty state during the
   * first poll or never showed the right one at all.
   */
  polled: boolean;
  setStatus(s: GitStatusSummary | null): void;
  /** Look up the git status code for a workspace-relative path. */
  fileStatus(path: string): GitFileStatus | null;
  /**
   * Returns true if any file under a given directory prefix has a
   * non-clean status. Used for folder rollup dots.
   */
  dirHasChanges(dirPath: string): boolean;
}

export const useGit = create<GitState>((set, get) => ({
  status: null,
  polled: false,

  setStatus(s) {
    set({ status: s, polled: true });
  },

  fileStatus(path) {
    const files = get().status?.files;
    if (!files) return null;
    const norm = path.replace(/\\/g, '/');
    const entry = files.find((f) => f.path === norm);
    return entry?.status ?? null;
  },

  dirHasChanges(dirPath) {
    const files = get().status?.files;
    if (!files) return false;
    const norm = (dirPath.endsWith('/') ? dirPath : dirPath + '/').replace(/\\/g, '/');
    return files.some((f) => f.path.startsWith(norm));
  }
}));

// ============================================================
// Bootstrap subscription — call once from the app entry point
// so the store stays live across component mounts/unmounts.
// ============================================================

let _bootstrapped = false;

export function bootstrapGitStore(): void {
  if (_bootstrapped) return;
  _bootstrapped = true;

  // Seed with latest cached value from main.
  window.api.git.getStatus().then((s) => {
    useGit.getState().setStatus(s);
  }).catch(() => undefined);

  // Subscribe to live updates.
  window.api.git.onStatusUpdate((summary) => {
    useGit.getState().setStatus(summary);
  });
}
