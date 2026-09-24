import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import { Agent } from '../agent/agent';
import { announceTaskHooks } from './task-hooks';
import type { AgentDeps } from '../agent/agent';
import { FileStateTracker } from '../agent/file-state-tracker';
import { getMode } from '../agent/modes';
import type { ModeId } from '../agent/modes';
import { toolsForMode } from '../tools/registry';
import { IPC } from '@shared/ipc-channels';
import type { BackgroundTaskStatus, BackgroundTaskSummary } from '@shared/types';
import type { GitService } from '../git/service';
import { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import { loadEnvManifest } from '../env-manifest/loader';
import { isWorkspaceTrusted, setWorkspaceTrusted } from '../core/workspace-trust';
import { getDb } from '../persistence/db';
import { workspaceIdFromPath } from '../persistence/chat-store';
import { notifyUser } from '../core/notify';
import { sendIfAlive } from '../core/send-if-alive';
import {
  GIT_NETWORK_TIMEOUT_MS,
  diffBaseFor,
  isPullRequestNumber,
  prFetchArgs,
  prHeadRef,
  prTaskMergeRefusal,
  pushPlanFor,
} from './pr-task';

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);
const SETUP_TIMEOUT_MS = 120_000;

/** Branch name for an isolated background task. */
/**
 * The deps a background TASK runs on.
 *
 * Exported and pure for the same reason `childDeps` is: it is the definition
 * of what a dispatched agent is, and two of the dispatcher's deps are the
 * dispatcher's own.
 *
 *   fileStateTracker  A fleet task is the longest-lived agent here and the one
 *                     most likely to write — its output IS a diff. The gate is
 *                     `ctx.fileStateTracker && !hasBeenRead(path)`, so the
 *                     factory never passing one made it an absence rather than
 *                     a refusal. Sharing the dispatcher's would be wrong too:
 *                     a task has its own history, and an ISOLATED one has its
 *                     own workspace, where a read recorded against the main
 *                     tree says nothing about the same path in a worktree.
 *
 *   compactor         is bound to an agent. Inherited, a task compacting at
 *                     75% would rewrite the dispatcher's transcript;
 *                     `dispatch` builds it one of its own once the agent
 *                     exists, which is also the first compaction a task has
 *                     ever had.
 */
export function taskDeps(parent: AgentDeps, task: BackgroundTask): AgentDeps {
  const mode = getMode(task.mode);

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
    // A fresh agent has read nothing, and this one may be reading a worktree.
    fileStateTracker: new FileStateTracker(),
    // Bound to the dispatcher; `dispatch` builds the task its own.
    compactor: undefined,
    // Persist into the task's own archived transcript chat when one was
    // created at dispatch; otherwise run transcript-less as before.
    chatPersistence: task.chatId ? parent.chatPersistence : undefined,
    currentChatId: task.chatId ?? `background-${task.id}`,
    subagentManager: undefined
  };
}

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
  /** Linked transcript chat — the task agent persists its full history
   *  here (created archived so it doesn't clutter the sidebar). */
  chatId?: string;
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
  /** The pull request this task fixes (`/fix-pr`); see pr-task.ts. */
  pullRequest?: number;
  recentOutput: string[];
  agent?: Agent;
}

/** The one summary of a task the renderer is sent — by the IPC list and by
 *  the update broadcast alike, which used to build it twice. */
export function taskSummary(t: BackgroundTask): BackgroundTaskSummary {
  return {
    id: t.id,
    prompt: t.prompt,
    mode: t.mode,
    status: t.status,
    chatId: t.chatId,
    createdAt: t.createdAt,
    startedAt: t.startedAt,
    endedAt: t.endedAt,
    branch: t.branch,
    prUrl: t.prUrl,
    ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}),
    recentOutput: t.recentOutput,
    error: t.error,
  };
}

export interface DispatchOpts {
  prompt: string;
  mode?: ModeId;
  /** Base branch for the worktree. Defaults to HEAD. */
  branch?: string;
  isolateInWorktree?: boolean;
  autoOpenPR?: boolean;
  /** Follow-up: adopt the worktree + branch of this finished task instead of
   *  creating a new one. Overrides isolateInWorktree. */
  resumeTaskId?: string;
  /** Fix this pull request: the worktree is cut from its head (pr-task.ts).
   *  Implies isolation, and never falls back to the main tree. */
  pullRequest?: number;
}

export class BackgroundManager {
  private tasks = new Map<string, BackgroundTask>();
  /** Follow-up context (previous prompt + outcome) keyed by NEW task id —
   *  prepended to the agent brief, never shown as the task's own prompt. */
  private followUpPreambles = new Map<string, string>();
  private readonly timeoutMs = 10 * 60 * 1000;
  /** Internal subscribers (Pulse aggregator + future consumers). Renderer
   *  notifications still go through `broadcastUpdate` → IPC; these
   *  callbacks let main-side code react in-process without polling. */
  private listeners = new Set<() => void>();
  /** The status each task was last announced to hooks with — see
   *  `announceTaskHooks`, which detects the edge rather than trusting six
   *  transitions to remember to report themselves. */
  private announcedTaskStatus = new Map<string, BackgroundTaskStatus>();

  constructor(
    private mainWindow: BrowserWindow,
    private gitService: GitService,
    private agentDepsFactory: () => AgentDeps
  ) {
    this.loadPersisted();
  }

  // ── Persistence — fleet history survives a restart ──────────────────────
  // Every state change flows through broadcastUpdate(), so a single upsert
  // sweep there keeps the table honest. Best-effort throughout: a DB hiccup
  // degrades to the old in-memory behaviour, never breaks a dispatch.

  private static readonly PERSIST_LIMIT = 50;

  private loadPersisted(): void {
    try {
      const rows = getDb()
        .prepare(
          `SELECT * FROM background_tasks ORDER BY created_at DESC LIMIT ${BackgroundManager.PERSIST_LIMIT}`
        )
        .all() as Array<Record<string, unknown>>;
      // Insert oldest-first so map iteration order matches history.
      for (const r of rows.reverse()) {
        const stored = String(r.status);
        // A task that was live when the app closed can never resume — its
        // agent died with the process. Surface that honestly.
        const interrupted = stored === 'running' || stored === 'pending';
        const task: BackgroundTask = {
          id: String(r.id),
          prompt: String(r.prompt),
          mode: String(r.mode) as ModeId,
          status: interrupted ? 'aborted' : (stored as BackgroundTask['status']),
          worktreePath: (r.worktree_path as string | null) ?? undefined,
          branch: (r.branch as string | null) ?? undefined,
          createdAt: Number(r.created_at),
          startedAt: (r.started_at as number | null) ?? undefined,
          endedAt: (r.ended_at as number | null) ?? undefined,
          result: (r.result as string | null) ?? undefined,
          error: interrupted
            ? 'Interrupted — the app closed while this task was running.'
            : ((r.error as string | null) ?? undefined),
          prUrl: (r.pr_url as string | null) ?? undefined,
          chatId: (r.chat_id as string | null) ?? undefined,
          pullRequest: isPullRequestNumber(r.pull_request) ? r.pull_request : undefined,
          recentOutput: (() => {
            try {
              const parsed: unknown = JSON.parse(String(r.recent_output ?? '[]'));
              return Array.isArray(parsed) ? (parsed as string[]) : [];
            } catch {
              return [];
            }
          })(),
        };
        this.tasks.set(task.id, task);
        // Yesterday's fleet is not new work: seeding here is what stops the
        // restore sweep firing TaskCreated for every row it read back.
        this.announcedTaskStatus.set(task.id, task.status);
        if (interrupted) this.persistTask(task);
      }
      if (rows.length > 0) logger.info(`[fleet] restored ${rows.length} persisted background tasks`);
    } catch (err) {
      logger.warn('[fleet] could not load persisted tasks:', err);
    }
  }

  private persistTask(t: BackgroundTask): void {
    try {
      getDb()
        .prepare(
          `INSERT OR REPLACE INTO background_tasks
           (id, prompt, mode, status, worktree_path, branch, created_at, started_at, ended_at, result, error, pr_url, recent_output, chat_id, pull_request)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          t.id,
          t.prompt,
          t.mode,
          t.status,
          t.worktreePath ?? null,
          t.branch ?? null,
          t.createdAt,
          t.startedAt ?? null,
          t.endedAt ?? null,
          t.result ?? null,
          t.error ?? null,
          t.prUrl ?? null,
          JSON.stringify(t.recentOutput.slice(-50)),
          t.chatId ?? null,
          t.pullRequest ?? null
        );
    } catch {
      // Best-effort — see class note.
    }
  }

  /** Register a callback fired on every task state change. Returns the
   *  unsubscribe handle. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async dispatch(opts: DispatchOpts): Promise<BackgroundTask> {
    // Isolation without a workspace would silently degrade to running in
    // no-man's-land — refuse up front; the composer surfaces the message.
    if ((opts.isolateInWorktree || opts.pullRequest !== undefined) && !this.agentDepsFactory().workspace.getRoot()) {
      throw new Error('Open a workspace before dispatching background tasks.');
    }
    if (opts.pullRequest !== undefined && !isPullRequestNumber(opts.pullRequest)) {
      throw new Error(`"${String(opts.pullRequest)}" is not a pull request number.`);
    }
    const id = randomUUID();
    const slug = id.slice(0, 8);
    const resolvedMode: ModeId = opts.mode ?? 'agent';

    const task: BackgroundTask = {
      id,
      prompt: opts.prompt,
      mode: resolvedMode,
      status: 'pending',
      createdAt: Date.now(),
      recentOutput: [],
      ...(opts.pullRequest ? { pullRequest: opts.pullRequest } : {}),
    };
    // Full transcript: give the task its own ARCHIVED chat so its agent
    // persists real history — reviewable from the task row, invisible in
    // the sidebar list. Best-effort; without persistence the task still
    // runs exactly as before (transcript-less).
    try {
      const parentDeps = this.agentDepsFactory();
      const cp = parentDeps.chatPersistence;
      if (cp) {
        const wid = parentDeps.workspace.getRoot()
          ? workspaceIdFromPath(parentDeps.workspace.getRoot()!)
          : '';
        const chat = cp.createChat(wid, opts.prompt.slice(0, 60) || 'Background task');
        cp.setArchived(chat.id, true);
        task.chatId = chat.id;
      }
    } catch {
      // Key not initialised yet or persistence down — run transcript-less.
    }
    this.tasks.set(id, task);
    this.broadcastUpdate();

    // Follow-up: adopt the finished task's worktree + branch so the new run
    // continues exactly where it left off (env already set up there).
    if (opts.resumeTaskId) {
      const source = this.tasks.get(opts.resumeTaskId);
      if (!source) {
        task.status = 'failed';
        task.error = `Follow-up source task ${opts.resumeTaskId.slice(0, 8)} not found.`;
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return task;
      }
      if (source.status === 'running' || source.status === 'pending') {
        task.status = 'failed';
        task.error = 'Follow-up source task is still running — wait for it to finish.';
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return task;
      }
      if (source.worktreePath && existsSync(source.worktreePath)) {
        task.worktreePath = source.worktreePath;
        task.branch = source.branch;
        // The new agent shares no history with the old one — hand it the
        // previous brief + outcome so "also do X" has its antecedent.
        this.followUpPreambles.set(
          task.id,
          `This is a FOLLOW-UP in the same worktree as a previous task.\n` +
            `Previous task: ${source.prompt.slice(0, 400)}\n` +
            (source.result ? `Previous outcome: ${source.result.slice(0, 800)}\n` : '') +
            `The worktree already contains that work — build on it.\n\n`
        );
      } else if (source.worktreePath) {
        task.status = 'failed';
        task.error = 'Follow-up worktree no longer exists (merged or cleaned up).';
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return task;
      }
      // Source without a worktree ran in the main workspace — so does the
      // follow-up; nothing to adopt.
    } else if (task.pullRequest) {
      // A PR fix runs on the PR's head or not at all: the fallback every
      // other task has — the main working tree — is the user's own branch.
      const failure = await this.fetchPullRequestHead(task.pullRequest);
      if (!failure) await this.tryCreateWorktree(task, slug, prHeadRef(task.pullRequest));
      const why = failure ?? (task.worktreePath ? null : 'the worktree for it could not be created (see the log).');
      if (why) {
        task.status = 'failed';
        task.error = `Could not start on pull request #${task.pullRequest}: ${why}`;
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return task;
      }
      if (await this.runManifestSetup(task)) {
        this.broadcastUpdate();
        return task;
      }
    } else if (opts.isolateInWorktree) {
      // Attempt worktree creation if requested.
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
    if (task.pullRequest) throw new Error(prTaskMergeRefusal(task.pullRequest));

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

    const base = diffBaseFor(task);
    const shortstat = (await git.raw(['diff', '--shortstat', `${base}...${task.branch}`])).trim();
    let diff = await git.raw(['diff', `${base}...${task.branch}`]);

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

    // Its own compactor, bound to ITSELF and to the worktree it is rooted in.
    // A fleet task runs for minutes and its transcript grows the whole time;
    // until this, the one agent in the app most likely to need compaction was
    // the only one that could not, because the dispatcher's deps never
    // carried one to spread.
    try {
      const { Compactor } = await import('../agent/compactor');
      agent.updateDeps({
        compactor: new Compactor({
          agent,
          summariser: async () => ({
            provider: deps.provider,
            model: deps.model,
            apiKey: deps.apiKey,
          }),
          mainWindow: this.mainWindow,
          mode: () => deps.mode,
          workspace: deps.workspace,
          fileStateTracker: deps.fileStateTracker,
        }),
      });
    } catch {
      /* unreachable compactor — the task runs without one, as it always did */
    }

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
      // Live spectating: mirror every event onto the chat stream under the
      // task's transcript chatId. With that transcript OPEN the renderer's
      // coalescer paints the timeline like any active session; otherwise
      // the events only feed the running-dot / live-tail stores.
      if (task.chatId && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Chat.AgentEvent, e, task.chatId);
      }
    });

    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort();
      agent.abort();
    }, this.timeoutMs);

    try {
      const preamble = this.followUpPreambles.get(task.id) ?? '';
      this.followUpPreambles.delete(task.id);
      await agent.sendMessage(preamble + task.prompt);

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
        const opened = await this.tryOpenPR(task, completionResult);
        if ('url' in opened) task.prUrl = opened.url;
      }

      this.broadcastUpdate();
      notifyUser(this.mainWindow, 'Background task finished', task.prompt);
    } catch (err) {
      task.status = 'failed';
      task.error = err instanceof Error ? err.message : String(err);
      task.endedAt = Date.now();
      this.broadcastUpdate();
      notifyUser(this.mainWindow, 'Background task failed', task.prompt);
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

    // `.vellum/env.yaml` comes out of the open folder, and `setup[]` is shell.
    // Cloning a repository and dispatching one isolated task is then enough to
    // run its author's commands with the full parent environment — the exact
    // case workspace-trust.ts was written for ("everything project-local that
    // can execute code must be gated on isTrusted(root)"), and the one place
    // that was missing the gate. Same door as the MCP prompt, because that is
    // the only way a workspace becomes trusted.
    if (!isWorkspaceTrusted(root) && !(await this.confirmUntrustedSetup(root, manifest.setup))) {
      task.status = 'failed';
      task.error =
        `env.yaml setup was not run: ${root} is not a trusted project. ` +
        'Dispatch again and choose Trust & Run to allow its setup commands.';
      task.endedAt = Date.now();
      this.broadcastUpdate();
      return true;
    }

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

  /** The prompt that grants it: the commands verbatim, and the folder they
   *  came from. Answering yes with the box ticked trusts the project, so the
   *  next task in it runs setup without asking again. */
  private async confirmUntrustedSetup(root: string, commands: string[]): Promise<boolean> {
    const { response, checkboxChecked } = await dialog.showMessageBox(this.mainWindow, {
      type: 'warning',
      buttons: ['Cancel', 'Trust & Run'],
      defaultId: 0,
      cancelId: 0,
      title: 'Untrusted project',
      message: `This project wants to run ${commands.length} setup command${commands.length > 1 ? 's' : ''} before the task starts.`,
      detail:
        `From ${path.join(root, '.vellum', 'env.yaml')}:\n\n` +
        commands.map((c) => `  ${c}`).join('\n') +
        `\n\nOnly run these if you trust ${root}.`,
      checkboxLabel: 'Remember my choice for this project',
      checkboxChecked: true,
    });
    if (response !== 1) return false;
    if (checkboxChecked) setWorkspaceTrusted(root, true);
    return true;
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

      /**
       * The worktree exists — tell whoever asked to hear about it.
       *
       * AWAITED, not fired and forgotten, so a hook that prepares the
       * worktree lands before the project's own `.vellum/env.yaml` setup
       * commands run in it. Safe to await because `HookManager.execute`
       * bounds every hook at ten seconds.
       *
       * The outcome is deliberately IGNORED. Every other blocking hook here
       * tightens — `PreToolUse` stops a tool, `PermissionRequest` denies —
       * and blocking this one would do the opposite: the fallback for a
       * worktree that cannot be made is running the task in the user's MAIN
       * working tree, so a hook that blocked would take the task OUT of
       * isolation and widen its blast radius.
       */
      await deps.hooks?.fire('WorktreeCreate', {
        name: branchName,
        path: worktreePath,
        taskId: task.id,
        mode: task.mode,
      });
    } catch (err) {
      logger.warn(
        'BackgroundManager: worktree creation failed; falling back to non-isolated:',
        err instanceof Error ? err.message : String(err)
      );
      // Non-fatal — task continues without isolation.
    }
  }

  /**
   * Bring a PR head into `refs/vellum/pr/<n>`. Null on success, otherwise the
   * reason in words — the task's error is what the row shows.
   */
  private async fetchPullRequestHead(n: number): Promise<string | null> {
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) return 'no workspace is open.';
    try {
      await execFileAsync('git', prFetchArgs(n), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS });
      return null;
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      if (e.killed) return `fetching it from origin took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s.`;
      return (e.stderr?.trim().split('\n').pop() || e.message || String(err)).trim();
    }
  }

  /**
   * Put a PR-fix task's commits on the pull request's own branch. Only ever
   * from the user's click (the row confirms first): it is the one step here
   * that publishes anything. Never forced — pr-task.ts `pushPlanFor`.
   */
  async pushToPullRequest(id: string): Promise<{ branch: string }> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (!task.pullRequest) throw new Error('This task does not fix a pull request.');
    if (task.status !== 'completed') throw new Error(`Task ${id.slice(0, 8)} has not finished (status: ${task.status}).`);
    if (!task.branch || !task.worktreePath) throw new Error('This task has no worktree branch to push.');
    const n = task.pullRequest;
    let view: { headRefName?: unknown; isCrossRepository?: unknown };
    try {
      const { stdout } = await execFileAsync('gh', ['pr', 'view', String(n), '--json', 'headRefName,isCrossRepository'], {
        cwd: task.worktreePath,
        timeout: GIT_NETWORK_TIMEOUT_MS,
      });
      view = JSON.parse(stdout) as typeof view;
    } catch (err) {
      throw new Error(`Could not read pull request #${n} with gh: ${err instanceof Error ? err.message : String(err)}`);
    }
    const plan = pushPlanFor(n, task.branch, view);
    if (!plan.ok) throw new Error(plan.reason);
    try {
      await execFileAsync('git', plan.args, { cwd: task.worktreePath, timeout: GIT_NETWORK_TIMEOUT_MS });
    } catch (err) {
      const msg = (err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err));
      throw new Error(
        /rejected|non-fast-forward|fetch first/i.test(msg)
          ? `Pull request #${n} has new commits since this task started, so the push was refused rather than overwrite them. Follow up on the task to rebase it.`
          : `Pushing to pull request #${n} failed: ${msg}`
      );
    }
    return { branch: plan.target };
  }

  /** Manual PR creation from the task row (autoOpenPR was off, or it
   *  failed). Throws with a readable message so the renderer can toast. */
  async openPRFor(taskId: string): Promise<string> {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error('Task not found.');
    if (!task.branch) throw new Error('Task has no branch — nothing to open a PR from.');
    if (task.pullRequest) throw new Error(prTaskMergeRefusal(task.pullRequest));
    if (task.prUrl) return task.prUrl;
    const root = this.agentDepsFactory().workspace.getRoot();
    // A branch with no commits of its own cannot be a pull request; gh says
    // so in a line nobody saw, and the row used to guess "not signed in".
    if (root) {
      const ahead = Number((await this.gitService.for(root).raw(['rev-list', '--count', `HEAD..${task.branch}`])).trim());
      if (ahead === 0) {
        const dirty = task.worktreePath
          ? (await this.gitService.for(task.worktreePath).raw(['status', '--porcelain']).catch(() => '')).trim() !== ''
          : false;
        throw new Error(
          dirty
            ? `${task.branch} has no commits yet — the task left its changes uncommitted in the worktree. Follow up on the task and ask it to commit them, then open the PR.`
            : `${task.branch} has no commits yet, so there is nothing to open a pull request from.`
        );
      }
    }
    // gh pr create needs the branch on the remote — push first (idempotent).
    const cwd = task.worktreePath ?? root ?? process.cwd();
    try {
      await execFileAsync('git', ['push', '-u', 'origin', task.branch], { cwd, timeout: GIT_NETWORK_TIMEOUT_MS });
    } catch (err) {
      throw new Error(
        `Pushing ${task.branch} failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const opened = await this.tryOpenPR(task, undefined);
    if ('error' in opened) throw new Error(opened.error);
    task.prUrl = opened.url;
    this.broadcastUpdate();
    return opened.url;
  }

  /** gh's own reason on failure, never a guess at one. */
  private async tryOpenPR(
    task: BackgroundTask,
    result: string | undefined
  ): Promise<{ url: string } | { error: string }> {
    try {
      await execFileAsync('gh', ['--version'], { timeout: GIT_NETWORK_TIMEOUT_MS });
    } catch {
      logger.warn('BackgroundManager: gh CLI not found; skipping PR creation.');
      return { error: 'The GitHub CLI (gh) is not installed, so the pull request could not be opened.' };
    }

    const title = `vellum/bg-${task.id.slice(0, 8)}: background task`;
    const body = result ?? task.prompt.slice(0, 200);

    try {
      const deps = this.agentDepsFactory();
      const cwd = task.worktreePath ?? deps.workspace.getRoot() ?? process.cwd();
      const { stdout } = await execFileAsync(
        'gh',
        ['pr', 'create', '--title', title, '--body', body],
        { cwd, timeout: GIT_NETWORK_TIMEOUT_MS }
      );
      return { url: stdout.trim() };
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      const reason = e.killed
        ? `gh took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s`
        : (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
      logger.warn('BackgroundManager: gh pr create failed:', reason);
      return { error: `gh pr create failed: ${reason}` };
    }
  }

  private buildTaskDeps(task: BackgroundTask): AgentDeps {
    return taskDeps(this.agentDepsFactory(), task);
  }

  /**
   * Fire the two task lifecycle hooks for whatever moved since the last
   * sweep. `agentDepsFactory` throws when no provider is configured — the
   * dispatch path guards it the same way — and a statistics-shaped side
   * effect must never be the thing that breaks a broadcast.
   */
  private announceTaskLifecycle(): void {
    let hooks: AgentDeps['hooks'];
    try {
      hooks = this.agentDepsFactory().hooks;
    } catch {
      return;
    }
    if (!hooks) return;
    announceTaskHooks(this.tasks.values(), this.announcedTaskStatus, (event, payload) => {
      void hooks.fire(event, payload);
    });
  }

  private broadcastUpdate(): void {
    // Persist first — every task state change funnels through here, so one
    // sweep keeps the fleet history table honest (cheap at the 50-task cap).
    for (const t of this.tasks.values()) this.persistTask(t);
    // Before the destroyed-window return below: a hook is main-side
    // automation and does not stop mattering when the window is gone.
    this.announceTaskLifecycle();
    // Notify in-process listeners first — Pulse aggregator etc. — even if
    // the window is gone we still want main-side state to track tasks.
    for (const cb of this.listeners) {
      try { cb(); } catch { /* ignore listener throws */ }
    }
    if (this.mainWindow.isDestroyed()) return;
    sendIfAlive(this.mainWindow, IPC.Background.Update, Array.from(this.tasks.values()).map(taskSummary));
  }
}
