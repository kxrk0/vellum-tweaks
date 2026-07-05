import { randomUUID } from 'node:crypto';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import type { BrowserWindow } from 'electron';
import { Agent } from '../agent/agent';
import type { AgentDeps } from '../agent/agent';
import { MODES } from '../agent/modes';
import type { ModeId } from '../agent/modes';
import { toolsForMode } from '../tools/registry';
import { IPC } from '@shared/ipc-channels';
import type { BackgroundTaskSummary } from '@shared/types';
import type { GitService } from '../git/service';
import { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import { loadEnvManifest } from '../env-manifest/loader';

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);
const SETUP_TIMEOUT_MS = 120_000;

/** Branch name for an isolated background task. */
export function bgBranchName(slug: string): string {
  return `vellum/bg-${slug}`;
}

/** Worktree directory for an isolated background task — a sibling of the
 *  workspace (a worktree can't live inside the main worktree). Built with
 *  path.join so it normalises cleanly on Windows instead of the old
 *  `${root}/../name` string concat that mixed `\` and `/`. */
export function bgWorktreePath(workspaceRoot: string, slug: string): string {
  return path.join(workspaceRoot, '..', `vellum-bg-${slug}`);
}

export interface BackgroundTask {
  id: string;
  prompt: string;
  mode: ModeId;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'aborted';
  /** Path to the git worktree (when isolateInWorktree was requested). */
  worktreePath?: string;
  /** Branch name in the worktree (when isolateInWorktree was requested). */
  branch?: string;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  result?: string;
  error?: string;
  prUrl?: string;
  recentOutput: string[];
  agent?: Agent;
}

export interface DispatchOpts {
  prompt: string;
  mode?: ModeId;
  /** Base branch for the worktree. Defaults to HEAD. */
  branch?: string;
  isolateInWorktree?: boolean;
  autoOpenPR?: boolean;
}

export class BackgroundManager {
  private tasks = new Map<string, BackgroundTask>();
  private readonly timeoutMs = 10 * 60 * 1000;
  /** Internal subscribers (Pulse aggregator + future consumers). Renderer
   *  notifications still go through `broadcastUpdate` → IPC; these
   *  callbacks let main-side code react in-process without polling. */
  private listeners = new Set<() => void>();

  constructor(
    private mainWindow: BrowserWindow,
    private gitService: GitService,
    private agentDepsFactory: () => AgentDeps
  ) {}

  /** Register a callback fired on every task state change. Returns the
   *  unsubscribe handle. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async dispatch(opts: DispatchOpts): Promise<BackgroundTask> {
    const id = randomUUID();
    const slug = id.slice(0, 8);
    const resolvedMode: ModeId = opts.mode ?? 'agent';

    const task: BackgroundTask = {
      id,
      prompt: opts.prompt,
      mode: resolvedMode,
      status: 'pending',
      createdAt: Date.now(),
      recentOutput: []
    };
    this.tasks.set(id, task);
    this.broadcastUpdate();

    // Attempt worktree creation if requested.
    if (opts.isolateInWorktree) {
      await this.tryCreateWorktree(task, slug, opts.branch);
      // A fresh worktree has no node_modules/build output — run the
      // workspace's .vellum/env.yaml setup commands inside it first so the
      // agent (and its verify steps) land in a working environment.
      if (task.worktreePath) {
        const failed = await this.runManifestSetup(task);
        if (failed) {
          this.broadcastUpdate();
          return task;
        }
      }
    }

    task.status = 'running';
    task.startedAt = Date.now();
    this.broadcastUpdate();

    // Fire-and-forget — the agent runs asynchronously.
    this.runTask(task, opts.autoOpenPR ?? false).catch((err) => {
      if (task.status === 'running') {
        task.status = 'failed';
        task.error = err instanceof Error ? err.message : String(err);
        task.endedAt = Date.now();
        this.broadcastUpdate();
      }
    });

    return task;
  }

  list(): BackgroundTask[] {
    return Array.from(this.tasks.values());
  }

  abort(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.status === 'running' || task.status === 'pending') {
      task.agent?.abort();
      task.status = 'aborted';
      task.endedAt = Date.now();
      this.broadcastUpdate();
    }
  }

  abortAll(): void {
    for (const task of this.tasks.values()) {
      if (task.status === 'running' || task.status === 'pending') {
        task.agent?.abort();
        task.status = 'aborted';
        task.endedAt = Date.now();
      }
    }
    this.broadcastUpdate();
  }

  async mergeTask(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.status !== 'completed') {
      throw new Error(`Task ${id} is not completed (status: ${task.status}).`);
    }
    if (!task.worktreePath || !task.branch) {
      throw new Error(`Task ${id} was not run in an isolated worktree.`);
    }

    const deps = this.agentDepsFactory();
    const workspaceRoot = deps.workspace.getRoot();
    if (!workspaceRoot) throw new Error('No workspace open; cannot merge.');

    const git = this.gitService.for(workspaceRoot);
    await git.fetch();
    await git.merge([task.branch]);

    // The worktree's job is done once its branch is merged. Remove it so
    // isolated tasks don't leave a growing pile of sibling checkouts + stale
    // `git worktree list` entries on disk. Best-effort — a failed cleanup must
    // not fail the merge that already succeeded.
    if (task.worktreePath) {
      try {
        await git.raw(['worktree', 'remove', task.worktreePath, '--force']);
        task.worktreePath = undefined;
        this.broadcastUpdate();
      } catch (err) {
        logger.warn(
          'BackgroundManager: worktree cleanup after merge failed:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  /** Review a worktree task's changes before merging: committed work vs the
   *  merge-base (three-dot) plus anything still uncommitted in the worktree.
   *  Sizes capped — this feeds a review overlay, not a patch pipeline. */
  async taskDiff(id: string): Promise<{ branch: string; shortstat: string; diff: string }> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (!task.branch) throw new Error(`Task ${id} was not run in an isolated worktree.`);

    const deps = this.agentDepsFactory();
    const workspaceRoot = deps.workspace.getRoot();
    if (!workspaceRoot) throw new Error('No workspace open.');
    const git = this.gitService.for(workspaceRoot);

    const shortstat = (await git.raw(['diff', '--shortstat', `HEAD...${task.branch}`])).trim();
    let diff = await git.raw(['diff', `HEAD...${task.branch}`]);

    if (task.worktreePath) {
      try {
        const wt = this.gitService.for(task.worktreePath);
        const uncommitted = await wt.diff();
        if (uncommitted.trim()) {
          diff += `\n\n# --- uncommitted changes in the worktree ---\n\n${uncommitted}`;
        }
      } catch { /* worktree already removed — committed diff is the whole story */ }
    }

    const DIFF_CAP = 200 * 1024;
    if (diff.length > DIFF_CAP) {
      diff = `${diff.slice(0, DIFF_CAP)}\n\n[diff truncated at 200 KB]`;
    }
    return { branch: task.branch, shortstat: shortstat || 'no committed changes yet', diff };
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async runTask(task: BackgroundTask, autoOpenPR: boolean): Promise<void> {
    const deps = this.buildTaskDeps(task);
    const agent = new Agent(deps);
    task.agent = agent;

    let completionResult: string | undefined;
    agent.on((e) => {
      if (e.type === 'tool-execute-end' && e.name === 'attempt_completion' && !e.isError) {
        completionResult = e.result;
      }
      // Capture streamed text for recentOutput (keep last 50 lines).
      if (e.type === 'text-delta') {
        task.recentOutput.push(e.text);
        if (task.recentOutput.length > 50) task.recentOutput.shift();
        this.mainWindow.isDestroyed() || this.mainWindow.webContents.send(IPC.Background.Output, {
          id: task.id,
          line: e.text
        });
      }
    });

    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort();
      agent.abort();
    }, this.timeoutMs);

    try {
      await agent.sendMessage(task.prompt);

      if (timeoutController.signal.aborted) {
        task.status = 'failed';
        task.error = `Timed out after ${this.timeoutMs / 60_000} minutes.`;
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return;
      }

      if (task.status === 'aborted') {
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return;
      }

      task.status = 'completed';
      task.result = completionResult;
      task.endedAt = Date.now();

      if (autoOpenPR && task.branch) {
        task.prUrl = await this.tryOpenPR(task, completionResult);
      }

      this.broadcastUpdate();
    } catch (err) {
      task.status = 'failed';
      task.error = err instanceof Error ? err.message : String(err);
      task.endedAt = Date.now();
      this.broadcastUpdate();
    } finally {
      clearTimeout(timer);
    }
  }

  /** Run .vellum/env.yaml setup commands inside the task's worktree.
   *  Returns true when setup failed (task already marked failed). */
  private async runManifestSetup(task: BackgroundTask): Promise<boolean> {
    const deps = this.agentDepsFactory();
    const root = deps.workspace.getRoot();
    if (!root || !task.worktreePath) return false;

    const manifest = await loadEnvManifest(root);
    if (manifest.setup.length === 0) return false;

    for (const cmd of manifest.setup) {
      task.recentOutput.push(`[setup] ${cmd}`);
      this.broadcastUpdate();
      try {
        await execAsync(cmd, {
          cwd: task.worktreePath,
          timeout: SETUP_TIMEOUT_MS,
          env: { ...process.env, ...manifest.env },
          maxBuffer: 16 * 1024 * 1024,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        task.status = 'failed';
        task.error = `env.yaml setup failed at "${cmd}": ${msg}`;
        task.endedAt = Date.now();
        logger.warn('[background] manifest setup failed:', msg);
        return true;
      }
    }
    return false;
  }

  private async tryCreateWorktree(
    task: BackgroundTask,
    slug: string,
    baseBranch: string | undefined
  ): Promise<void> {
    const deps = this.agentDepsFactory();
    const workspaceRoot = deps.workspace.getRoot();
    if (!workspaceRoot) {
      logger.warn('BackgroundManager: no workspace root; skipping worktree creation.');
      return;
    }

    try {
      const git = this.gitService.for(workspaceRoot);
      // Verify we are inside a git repo — throws if not.
      await git.status();

      const branchName = bgBranchName(slug);
      const worktreePath = bgWorktreePath(workspaceRoot, slug);

      const addArgs: string[] = ['worktree', 'add', worktreePath, '-b', branchName];
      if (baseBranch) addArgs.push(baseBranch);

      await git.raw(addArgs);

      task.worktreePath = worktreePath;
      task.branch = branchName;
    } catch (err) {
      logger.warn(
        'BackgroundManager: worktree creation failed; falling back to non-isolated:',
        err instanceof Error ? err.message : String(err)
      );
      // Non-fatal — task continues without isolation.
    }
  }

  private async tryOpenPR(
    task: BackgroundTask,
    result: string | undefined
  ): Promise<string | undefined> {
    try {
      await execFileAsync('gh', ['--version']);
    } catch {
      logger.warn('BackgroundManager: gh CLI not found; skipping PR creation.');
      return undefined;
    }

    const title = `vellum/bg-${task.id.slice(0, 8)}: background task`;
    const body = result ?? task.prompt.slice(0, 200);

    try {
      const deps = this.agentDepsFactory();
      const cwd = task.worktreePath ?? deps.workspace.getRoot() ?? process.cwd();
      const { stdout } = await execFileAsync(
        'gh',
        ['pr', 'create', '--title', title, '--body', body],
        { cwd }
      );
      return stdout.trim();
    } catch (err) {
      logger.warn(
        'BackgroundManager: gh pr create failed:',
        err instanceof Error ? err.message : String(err)
      );
      return undefined;
    }
  }

  private buildTaskDeps(task: BackgroundTask): AgentDeps {
    const parent = this.agentDepsFactory();
    const mode = MODES[task.mode] ?? MODES['agent'];

    // Point file tools at the worktree when isolated. A prototype override of
    // getRoot() alone is NOT enough — resolvePath / getAllFiles / readFile /
    // writeFile all read the private `currentRoot` field directly, not
    // getRoot(), so an Object.create(parent) clone still resolved against the
    // MAIN root and the "isolated" task silently edited the user's working
    // tree. A real WorkspaceService rooted at the worktree fixes it at the
    // source: every path op resolves against currentRoot = the worktree.
    let workspace = parent.workspace;
    if (task.worktreePath) {
      const isolated = new WorkspaceService();
      isolated.setRoot(task.worktreePath);
      workspace = isolated;
    }

    return {
      ...parent,
      mode,
      tools: toolsForMode(mode),
      workspace,
      chatPersistence: undefined,
      currentChatId: `background-${task.id}`,
      // Prevent recursive dispatch.
      backgroundManager: undefined,
      subagentManager: undefined
    };
  }

  private broadcastUpdate(): void {
    // Notify in-process listeners first — Pulse aggregator etc. — even if
    // the window is gone we still want main-side state to track tasks.
    for (const cb of this.listeners) {
      try { cb(); } catch { /* ignore listener throws */ }
    }
    if (this.mainWindow.isDestroyed()) return;
    const summaries: BackgroundTaskSummary[] = Array.from(this.tasks.values()).map((t) => ({
      id: t.id,
      prompt: t.prompt,
      mode: t.mode,
      status: t.status,
      createdAt: t.createdAt,
      startedAt: t.startedAt,
      endedAt: t.endedAt,
      branch: t.branch,
      prUrl: t.prUrl,
      recentOutput: t.recentOutput,
      error: t.error
    }));
    this.mainWindow.webContents.send(IPC.Background.Update, summaries);
  }
}
