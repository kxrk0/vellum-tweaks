import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { GitStatusSummary, GitStatusFile, GitFileStatus } from '@shared/types';
import type { GitService } from './service';
import { logger } from '../core/logger';

/**
 * GitStatusPoller — polls `git status` on a timer and broadcasts a
 * GitStatusSummary to the renderer whenever the result changes.
 *
 * Diff-detection uses a stable string key so we never spam IPC with
 * identical payloads; the timer is only active when a workspace root
 * is set.
 */
export class GitStatusPoller {
  private timer: ReturnType<typeof setInterval> | null = null;
  private workspaceRoot: string | null = null;
  private latest: GitStatusSummary | null = null;
  /**
   * Stable serialisation of the last value BROADCAST, for change detection.
   * `null` means nothing has been sent yet — distinct from `''`, which means
   * "null was sent". Collapsing the two is what let a stale branch survive a
   * workspace switch: the clearing path checked `latest !== null`, and
   * setWorkspace had already nulled it.
   */
  private lastKey: string | null = null;

  constructor(
    private readonly mainWindow: BrowserWindow,
    private readonly gitService: GitService
  ) {}

  setWorkspace(root: string | null): void {
    if (root === this.workspaceRoot) return;
    this.workspaceRoot = root;
    this.latest = null;
    // Clear the renderer NOW, not after a successful poll. The new folder may
    // not be a repository at all — in which case no poll ever succeeds, and
    // the UI would go on showing the previous project's branch. It did.
    this.emit(null);
    if (root) {
      // Immediate poll so the UI doesn't wait out the first interval.
      this.poll().catch(() => undefined);
    }
  }

  /** Send a status to the renderer and remember what was sent. */
  private emit(summary: GitStatusSummary | null): void {
    this.lastKey = stableKey(summary);
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Git.StatusUpdate, summary);
    }
  }

  start(intervalMs = 5000): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      this.poll().catch(() => undefined);
    }, intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getLatest(): GitStatusSummary | null {
    return this.latest;
  }

  getWorkspaceRoot(): string | null {
    return this.workspaceRoot;
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async poll(): Promise<void> {
    const root = this.workspaceRoot;
    if (!root) return;
    try {
      const summary = await this.fetchStatus(root);
      // A poll that finished after the user switched away belongs to the old
      // repository — dropping it is the point.
      if (this.workspaceRoot !== root) return;
      if (stableKey(summary) === this.lastKey) return;
      this.latest = summary;
      this.emit(summary);
    } catch (err) {
      // Not a git repo, or git unavailable — clear the status silently.
      if (this.workspaceRoot !== root) return;
      if (this.lastKey !== '') {
        this.latest = null;
        this.emit(null);
      }
      logger.debug('GitStatusPoller: status fetch failed', err);
    }
  }

  private async fetchStatus(root: string): Promise<GitStatusSummary> {
    const git = this.gitService.for(root);
    // simple-git's status runs with a bare `-u`, which is `-uall`: every file
    // inside an untracked directory becomes its own entry. A sandbox project
    // that had run `npm install` reported 2,967 changes — `node_modules` and
    // a parcel cache, one row each — and the Changes panel mounted a row for
    // every one of them (user screenshot 2026-09-14). `-unormal` is git's own
    // default and what `git status` prints for a human: the directory, once.
    // A LATER -u wins, so this overrides the built-in flag.
    const raw = await git.status(['-unormal']);

    const files: GitStatusFile[] = raw.files.map((f) => {
      const combined = `${f.index}${f.working_dir}`.trim();
      let status: GitFileStatus;
      if (combined === '??' || f.index === '?' || f.working_dir === '?') {
        status = '??';
      } else if (combined.includes('R')) {
        status = 'R';
      } else if (combined.includes('A')) {
        status = 'A';
      } else if (combined.includes('D')) {
        status = 'D';
      } else if (combined.includes('U') || combined.includes('C') || combined.includes('u')) {
        status = 'U';
      } else {
        status = 'M';
      }
      // simple-git uses `to` for renames; fall back to `path`.
      const filePath = (f as { to?: string }).to || f.path;
      return { path: normalisePath(filePath), status };
    });

    return {
      branch: raw.current ?? 'HEAD',
      ahead: raw.ahead ?? 0,
      behind: raw.behind ?? 0,
      files
    };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalisePath(p: string): string {
  return p.replace(/\\/g, '/');
}

function stableKey(s: GitStatusSummary | null): string {
  if (!s) return '';
  const sorted = [...s.files].sort((a, b) => a.path.localeCompare(b.path));
  return `${s.branch}|${s.ahead}|${s.behind}|${sorted.map((f) => `${f.path}:${f.status}`).join(',')}`;
}
