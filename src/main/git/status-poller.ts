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
  /** Stable serialisation of `latest` used for change detection. */
  private lastKey = '';

  constructor(
    private readonly mainWindow: BrowserWindow,
    private readonly gitService: GitService
  ) {}

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
    this.latest = null;
    this.lastKey = '';
    // Kick off an immediate poll so the UI doesn't wait for the first interval.
    if (root) {
      this.poll().catch(() => undefined);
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
    if (!this.workspaceRoot) return;
    try {
      const summary = await this.fetchStatus(this.workspaceRoot);
      const key = stableKey(summary);
      if (key === this.lastKey) return;
      this.latest = summary;
      this.lastKey = key;
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Git.StatusUpdate, summary);
      }
    } catch (err) {
      // Not a git repo or git unavailable — clear status silently.
      if (this.latest !== null) {
        this.latest = null;
        this.lastKey = '';
        if (!this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send(IPC.Git.StatusUpdate, null);
        }
      }
      logger.debug('GitStatusPoller: status fetch failed', err);
    }
  }

  private async fetchStatus(root: string): Promise<GitStatusSummary> {
    const git = this.gitService.for(root);
    const raw = await git.status();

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
