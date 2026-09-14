import { create } from 'zustand';
import type { GitConnection } from '@shared/types';

/**
 * The wiring around the working tree — git binary, identity, remote, GitHub
 * credential — kept apart from `useGit`, which is the tree itself. They change
 * on different clocks: the status polls every 5 seconds, this moves only when
 * someone signs in, clones, or adds a remote.
 */
interface GitConnectionState {
  connection: GitConnection | null;
  /** True once an answer has arrived, whatever it said. */
  loaded: boolean;
  busy: boolean;
  set(c: GitConnection | null): void;
  refresh(force?: boolean): Promise<void>;
  setBusy(b: boolean): void;
}

export const useGitConnection = create<GitConnectionState>((set) => ({
  connection: null,
  loaded: false,
  busy: false,

  set(c) {
    set({ connection: c, loaded: true });
  },

  async refresh(force = false) {
    try {
      const c = await window.api.gitConnection.status(force);
      set({ connection: c, loaded: true });
    } catch {
      // Main is the only source; a failed probe leaves the last answer in
      // place rather than blanking a card the user is reading.
      set({ loaded: true });
    }
  },

  setBusy(b) {
    set({ busy: b });
  }
}));

/** One-line description of the single thing blocking remote work, or null.
 *  Mirrors main's `connectionGap` — the same four failures, in the same
 *  order, so the card and the agent's prompt never disagree. */
export function connectionGap(c: GitConnection | null): string | null {
  if (!c) return null;
  if (!c.gitAvailable) return 'gitMissing';
  if (!c.identity.name || !c.identity.email) return 'identityMissing';
  if (c.isRepo && c.remotes.length === 0) return 'noRemote';
  if (c.isRepo && !c.github.login && c.remotes.some((r) => /github\.com/i.test(r.url))) {
    return 'notSignedIn';
  }
  return null;
}

let _bootstrapped = false;

export function bootstrapGitConnectionStore(): void {
  if (_bootstrapped) return;
  _bootstrapped = true;
  void useGitConnection.getState().refresh();
  window.api.gitConnection.onChanged((c) => {
    useGitConnection.getState().set(c);
  });
  // Branch, upstream, remotes and even the git binary's relevance are all
  // per-repository. Main invalidates its cache on a root change; this is the
  // other half — asking again, so the panels reading this store show the new
  // repository instead of the last one's wiring.
  window.api.workspace.onRootChanged(() => {
    void useGitConnection.getState().refresh(true);
  });
}
