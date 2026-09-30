import { randomUUID } from 'node:crypto';
import { modelKnownTo } from '../agent/subagent-manager';
import { TASK_DIFF_TRUNCATED_NOTE, TASK_DIFF_UNCOMMITTED_MARKER } from '@shared/hunk-split';
import { existsSync } from 'node:fs';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import { Agent } from '../agent/agent';
import { announceTaskHooks } from './task-hooks';
import type { AgentDeps } from '../agent/agent';
import type { Tool } from '../tools/types';
import { FileStateTracker } from '../agent/file-state-tracker';
import { getMode } from '../agent/modes';
import type { ModeConfig, ModeId } from '../agent/modes';
import { toolsForMode } from '../tools/registry';
import { IPC } from '@shared/ipc-channels';
import type { AcceptanceResult, BackgroundTaskStatus, BackgroundTaskSummary, TaskActivity, TaskCheck, TaskUsage } from '@shared/types';
import type { GitService } from '../git/service';
import { createBranchBundle } from '../git/branch-bundle';
import { extractFindings, reviewApiArgs, reviewCommentBody, reviewDiffBlock, reviewPayload, reviewPostArgs, rightSideLines } from './pr-auto-review';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import { currentBranch, mergeConflicts, mergeInProgress } from './merge-preflight';
import { applyToTree } from './apply-to-tree';
import { previewPlan } from './task-preview';
import { readyToMerge } from '@shared/merge-ready';
import { carryWorkingChanges } from './carry-changes';
import { JUDGE_SYSTEM, TASK_QUESTION_SYSTEM, buildJudgePrompt, parseVerdict, taskQuestionPrompt, type JudgedLane } from './attempt-judge';
import { oneShotCompletion } from '../agent/one-shot';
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
  formatPrFeedback,
  isPullRequestNumber,
  prFeedbackArgs,
  prFeedbackBlock,
  failingChecks,
  ciLogArgs,
  clipCiLog,
  ciLogsBlock,
  MAX_CI_JOBS,
  prFetchArgs,
  unattendedGitEnv,
  prHeadRef,
  prTaskMergeRefusal,
  pushPlanFor,
} from './pr-task';
import { commitTaskWork, recordSetupFootprint, taskCommitBody, taskCommitSubject } from './task-commit';
import { taskPrBody, taskPrTitle } from './task-pr';
import { issueBlock, issueSource, issueTaskTitle, issueViewArgs, parseIssue } from './issue-task';
import { CHECK_FIELDS, checksOutputIsUsable, parseCheckRuns } from '../gh/check-parse';
import { acceptanceBrief, acceptanceRefusal } from '@shared/acceptance';
import { NoWorkspaceError } from './no-workspace-error';
import type { TaskPreviewResult } from '@shared/types';
import { notRun, parseStoredAcceptance, pendingAcceptance, runAcceptance } from './acceptance-run';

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
export function taskDeps(
  parent: AgentDeps,
  task: BackgroundTask,
  toolsFor: TaskToolsFor = toolsForMode
): AgentDeps {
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
    tools: toolsFor(mode),
    workspace,
    // A fresh agent has read nothing, and this one may be reading a worktree.
    fileStateTracker: new FileStateTracker(),
    // Bound to the dispatcher; `dispatch` builds the task its own.
    compactor: undefined,
    // An attempt may run on another model of the same provider; the key and
    // the provider handle are the dispatcher's either way.
    ...(task.model ? { model: task.model } : {}),
    // Persist into the task's own archived transcript chat when one was
    // created at dispatch; otherwise run transcript-less as before.
    chatPersistence: task.chatId ? parent.chatPersistence : undefined,
    currentChatId: task.chatId ?? `background-${task.id}`,
    subagentManager: undefined
  };
}

/** The tools a task's mode gives it on this host. The registry's own list on
 *  the desktop; `vellum serve` drops what a terminal cannot run (cli-tools.ts). */
export type TaskToolsFor = (mode: ModeConfig) => Tool[];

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
  /** A PR task that fixes the PR's failing CI rather than its review. */
  fixChecks?: boolean;
  /** What the project's own checks said in the worktree once it finished. */
  check?: TaskCheck;
  /** One of N attempts at the same brief (`/attempts`). */
  attemptGroup?: string;
  /** Runs on this model of the active provider instead of the dispatcher's. */
  model?: string;
  /** Set aside after another attempt was kept: worktree and branch removed. */
  discarded?: boolean;
  /** Merged by `mergeTask`, pushed by `pushToPullRequest`, or written into
   *  the user's tree uncommitted by `applyTask`. */
  landed?: 'merged' | 'pushed' | 'applied';
  /** What its merge moved the user's branch from and to — what `undoMerge` reverts. */
  merge?: { from: string; to: string; undone?: boolean };
  /** The brief's `done:` commands, run by the harness when the task ends. */
  acceptance?: AcceptanceResult[];
  /** The task plan step this task is (background/task-plans.ts). */
  planId?: string;
  planNode?: string;
  /** The GitHub issue this task fixes; its pull request closes it. */
  issue?: number;
  /** Where merging it would conflict, as of the last look (merge-preflight.ts). */
  conflicts?: { base: string; files: string[] };
  /** Its agent's requests, summed from `token-usage` events. */
  usage?: TaskUsage;
  /** An unattended review of `pullRequest`: posts its findings, changes nothing. */
  reviewOnly?: boolean;
  /** What the review posted: its finding count (and how many sat on a line), or why it posted nothing. */
  review?: { posted: number; inline?: number } | { skipped: string };
  /** Pending because MAX_RUNNING_TASKS others run; it starts when one ends. */
  queued?: boolean;
  /** Retried as a new task: this one no longer waits on anyone. */
  retried?: boolean;
  /** The step it is on; cleared when it stops running. */
  activity?: TaskActivity;
  /** The chat it was dispatched from. */
  originChatId?: string;
  recentOutput: string[];
  agent?: Agent;
}

/** The one summary of a task the renderer is sent — by the IPC list and by
 *  the update broadcast alike, which used to build it twice. */
/** A note to a running task, not a second brief: the same cap a runner puts
 *  on a message it forwards. */
export const MAX_TASK_NOTE_CHARS = 8 * 1024;
/** Tasks whose agents run at once; the rest wait their turn. Four is the
 *  widest `/attempts` race, so a full race still runs side by side, while
 *  ten dispatched tasks no longer open ten streams on one provider key. */
export const MAX_RUNNING_TASKS = 4;
/** A dev server's first compile; the window is a ceiling — it returns on the URL. */
const PREVIEW_SETTLE_MS = 20_000;
/** How long removing a worktree waits for its dev server to be gone. Windows
 *  refuses to delete a folder a live process sits in; past this, the removal
 *  is tried anyway and says why it failed. */
const PREVIEW_STOP_MS = 10_000;
/** One request over a few capped diffs (a judgment, a question); the ceiling, not a wait. */
const JUDGE_TIMEOUT_MS = 120_000;
/** A verdict, an answer or a patrol's proposals: JSON or prose well under this. */
const ASK_MAX_TOKENS = 4_000;
/** A review's prose kept to find its findings block in. */
const MAX_REVIEW_TEXT_CHARS = 512 * 1024;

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
    ...(t.check ? { check: t.check } : {}),
    ...(t.attemptGroup ? { attemptGroup: t.attemptGroup } : {}),
    ...(t.model ? { model: t.model } : {}),
    ...(t.discarded ? { discarded: true } : {}),
    ...(t.landed ? { landed: t.landed } : {}),
    ...(t.merge?.undone ? { undone: true } : t.landed === 'merged' && t.merge ? { undoable: true } : {}),
    ...(t.acceptance ? { acceptance: t.acceptance } : {}),
    ...(t.planId && t.planNode ? { planId: t.planId, planNode: t.planNode } : {}),
    ...(t.issue ? { issue: t.issue } : {}),
    ...(t.conflicts ? { conflicts: t.conflicts } : {}),
    ...(t.usage ? { usage: t.usage } : {}),
    ...(t.reviewOnly ? { reviewOnly: true } : {}),
    ...(t.review ? { review: t.review } : {}),
    ...(t.queued && t.status === 'pending' ? { queued: true } : {}),
    ...(t.retried ? { retried: true } : {}),
    ...(t.activity && t.status === 'running' ? { activity: t.activity } : {}),
    ...(t.originChatId ? { originChatId: t.originChatId } : {}),
    recentOutput: t.recentOutput,
    error: t.error,
  };
}

/**
 * Runs the project's checks in a finished task's worktree over the files it
 * changed. Built by the host that owns the verify runner (ipc/chat.ts); the
 * fleet only decides when.
 */
export type TaskChecker = (worktreePath: string, touched: string[]) => Promise<TaskCheck>;

/** Stored as JSON; a row from before usage was kept, or a damaged one, has none. */
/** The fields a row names a step by, and how long one may be: a command
 *  line or a path, never the content a write carries. */
const ACTIVITY_FIELDS = ['reason', 'path', 'command', 'pattern', 'query', 'url', 'action', 'symbol', 'description'] as const;
const MAX_ACTIVITY_FIELD_CHARS = 200;

export function taskActivity(tool: string, input: Record<string, unknown>): TaskActivity {
  const kept: Record<string, string> = {};
  for (const k of ACTIVITY_FIELDS) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) kept[k] = v.length > MAX_ACTIVITY_FIELD_CHARS ? `${v.slice(0, MAX_ACTIVITY_FIELD_CHARS)}…` : v;
  }
  return { tool, input: kept };
}

function parseStoredUsage(raw: unknown): TaskUsage | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const v = JSON.parse(raw) as Partial<TaskUsage>;
    return typeof v.requests === 'number' && typeof v.inputTokens === 'number' && typeof v.outputTokens === 'number' && typeof v.model === 'string'
      ? { requests: v.requests, inputTokens: v.inputTokens, outputTokens: v.outputTokens, model: v.model }
      : undefined;
  } catch {
    return undefined;
  }
}

const SHA = /^[0-9a-f]{7,64}$/;
function parseStoredMerge(raw: unknown): BackgroundTask['merge'] {
  if (typeof raw !== 'string') return undefined;
  try {
    const v = JSON.parse(raw) as { from?: unknown; to?: unknown; undone?: unknown };
    return typeof v.from === 'string' && typeof v.to === 'string' && SHA.test(v.from) && SHA.test(v.to)
      ? { from: v.from, to: v.to, ...(v.undone === true ? { undone: true } : {}) }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Stored as JSON; anything that is not one of the four shapes is no check. */
function parseStoredCheck(raw: unknown): TaskCheck | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const v = JSON.parse(raw) as { status?: unknown };
    // A check that was running when the app closed never finished.
    return v && (v.status === 'pass' || v.status === 'fail' || v.status === 'skipped') ? (v as TaskCheck) : undefined;
  } catch {
    return undefined;
  }
}

export interface DispatchOpts {
  prompt: string;
  mode?: ModeId;
  /** Base branch for the worktree. Defaults to HEAD. */
  branch?: string;
  isolateInWorktree?: boolean;
  /** With `isolateInWorktree`: fail when the worktree cannot be made, rather
   *  than run in the main checkout. A runner's checkout is where its next
   *  task starts from. */
  requireWorktree?: boolean;
  autoOpenPR?: boolean;
  /** Follow-up: adopt the worktree + branch of this finished task instead of
   *  creating a new one. Overrides isolateInWorktree. */
  resumeTaskId?: string;
  /** Fix this pull request: the worktree is cut from its head (pr-task.ts).
   *  Implies isolation, and never falls back to the main tree. */
  pullRequest?: number;
  /** With `pullRequest`: its failing checks' logs go into the brief. */
  fixChecks?: boolean;
  /** `done:` commands (shared/acceptance.ts), validated at dispatch. */
  acceptance?: string[];
  /** A task plan step (TaskPlan.id, TaskPlanNode.id). */
  planId?: string;
  planNode?: string;
  /** One of N attempts at the same brief; see `BackgroundTask.attemptGroup`. */
  attemptGroup?: string;
  /** A model of the active provider to run on instead of the dispatcher's. */
  model?: string;
  /** Fix this GitHub issue (issue-task.ts). Implies isolation, and never
   *  falls back to the main tree; `prompt` is extra instructions. */
  issue?: number;
  /** With `pullRequest`: review it, read-only, and post the findings on it
   *  (pr-auto-review.ts) instead of fixing it. */
  reviewOnly?: boolean;
  /** With `isolateInWorktree`: carry the user's uncommitted work into the
   *  worktree, after setup, so it is the task's to continue (carry-changes.ts). */
  carryChanges?: boolean;
  /** The chat it was dispatched from, which shows it while it matters. */
  originChatId?: string;
}

export class BackgroundManager {
  private tasks = new Map<string, BackgroundTask>();
  /** Follow-up context (previous prompt + outcome) keyed by NEW task id —
   *  prepended to the agent brief, never shown as the task's own prompt. */
  private followUpPreambles = new Map<string, string>();
  /** Appended to the brief the agent receives, never to the row's prompt:
   *  a `/fix-pr` task's GitHub feedback, keyed by task id. */
  private briefAddenda = new Map<string, string>();
  /** Who wrote the addendum, when other people did (a GitHub issue, review
   *  comments, CI logs): the task's turn starts with the egress seatbelt armed. */
  private briefSources = new Map<string, string>();
  private readonly timeoutMs = 10 * 60 * 1000;
  /** Each started task's whole run, post-steps included (commit, check,
   *  acceptance, review post): what `whenDone` answers. */
  private runs = new Map<string, Promise<void>>();
  /** Ready tasks waiting for a free slot, oldest first. */
  private waiting: Array<{ task: BackgroundTask; autoOpenPR: boolean }> = [];
  /** The diff a review task was handed, kept to anchor its findings to lines. */
  private reviewDiffs = new Map<string, string>();
  /** How each task was asked for, so Retry asks the same way. In memory: a
   *  task restored after a restart is retried from its own fields. */
  private dispatched = new Map<string, DispatchOpts>();
  /** A task's dev server, started from its worktree to look at before landing it. */
  private previews = new Map<string, { sessionId: string; url: string }>();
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
    private agentDepsFactory: () => AgentDeps,
    /** Absent in tests and hosts without a verify runner: no check is run
     *  and none is claimed. */
    private checker?: TaskChecker,
    private toolsFor: TaskToolsFor = toolsForMode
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
          check: parseStoredCheck(r.check_json),
          attemptGroup: (r.attempt_group as string | null) ?? undefined,
          model: (r.model as string | null) ?? undefined,
          discarded: r.discarded ? true : undefined,
          landed: r.landed === 'merged' || r.landed === 'pushed' || r.landed === 'applied' ? r.landed : undefined,
          acceptance: parseStoredAcceptance(r.acceptance_json),
          planId: (r.plan_id as string | null) ?? undefined,
          planNode: (r.plan_node as string | null) ?? undefined,
          issue: isPullRequestNumber(r.issue) ? r.issue : undefined,
          usage: parseStoredUsage(r.usage_json),
          originChatId: (r.origin_chat_id as string | null) ?? undefined,
          merge: parseStoredMerge(r.merge_json),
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
           (id, prompt, mode, status, worktree_path, branch, created_at, started_at, ended_at, result, error, pr_url, recent_output, chat_id, pull_request, check_json, attempt_group, model, discarded, landed, acceptance_json, plan_id, plan_node, issue, usage_json, origin_chat_id, merge_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          t.pullRequest ?? null,
          t.check && t.check.status !== 'running' ? JSON.stringify(t.check) : null,
          t.attemptGroup ?? null,
          t.model ?? null,
          t.discarded ? 1 : null,
          t.landed ?? null,
          t.acceptance ? JSON.stringify(t.acceptance) : null,
          t.planId ?? null,
          t.planNode ?? null,
          t.issue ?? null,
          t.usage ? JSON.stringify(t.usage) : null,
          t.originChatId ?? null,
          t.merge ? JSON.stringify(t.merge) : null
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
      throw new NoWorkspaceError();
    }
    if (opts.issue !== undefined && !isPullRequestNumber(opts.issue)) {
      throw new Error(`"${String(opts.issue)}" is not an issue number.`);
    }
    if (opts.issue !== undefined && !this.agentDepsFactory().workspace.getRoot()) {
      throw new NoWorkspaceError();
    }
    if (opts.pullRequest !== undefined && !isPullRequestNumber(opts.pullRequest)) {
      throw new Error(`"${String(opts.pullRequest)}" is not a pull request number.`);
    }
    if (opts.acceptance !== undefined) {
      const refusal = acceptanceRefusal(opts.acceptance);
      if (refusal) throw new Error(refusal);
    }
    if (opts.model) {
      // Refused here, with the provider's name, rather than as a 404 minutes
      // into a worktree the user is waiting on.
      const parent = this.agentDepsFactory();
      if (!modelKnownTo(parent.provider, opts.model, parent.model)) {
        throw new Error(
          `${parent.provider.displayName} has no model "${opts.model}". Pick one it lists in the model picker.`
        );
      }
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
      ...(opts.pullRequest && opts.fixChecks ? { fixChecks: true } : {}),
      ...(opts.acceptance?.length ? { acceptance: pendingAcceptance(opts.acceptance) } : {}),
      ...(opts.planId && opts.planNode ? { planId: opts.planId, planNode: opts.planNode } : {}),
      ...(opts.attemptGroup ? { attemptGroup: opts.attemptGroup } : {}),
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.issue ? { issue: opts.issue } : {}),
      ...(opts.pullRequest && opts.reviewOnly ? { reviewOnly: true } : {}),
      ...(opts.originChatId ? { originChatId: opts.originChatId } : {}),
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
        const chat = cp.createChat(wid, opts.prompt.slice(0, 60) || (opts.issue ? `Fix issue #${opts.issue}` : 'Background task'));
        cp.setArchived(chat.id, true);
        task.chatId = chat.id;
      }
    } catch {
      // Key not initialised yet or persistence down — run transcript-less.
    }
    this.tasks.set(id, task);
    this.dispatched.set(id, opts);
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
        // The branch is the follow-up's now; it answers for its own conflicts.
        source.conflicts = undefined;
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
      if (task.reviewOnly) {
        // A review runs nothing, so it needs no setup; it needs the diff.
        const unread = await this.attachPullRequestDiff(task, task.pullRequest);
        if (unread) {
          task.status = 'failed';
          task.error = `Could not read the diff of pull request #${task.pullRequest}: ${unread}`;
          task.endedAt = Date.now();
          this.broadcastUpdate();
          return task;
        }
      } else {
        if (await this.runManifestSetup(task)) {
          this.broadcastUpdate();
          return task;
        }
        if (task.fixChecks) await this.attachFailingCheckLogs(task, task.pullRequest);
        else await this.attachPullRequestFeedback(task, task.pullRequest);
      }
    } else if (opts.isolateInWorktree || task.issue) {
      // Attempt worktree creation if requested.
      await this.tryCreateWorktree(task, slug, opts.branch);
      if (!task.worktreePath && (opts.requireWorktree || task.issue)) {
        task.status = 'failed';
        task.error = 'Its worktree could not be created (see the log), and this task does not fall back to the main checkout.';
        task.endedAt = Date.now();
        this.broadcastUpdate();
        return task;
      }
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
      // After setup: carried work is the task's, and setup's footprint must
      // not count it as setup's.
      if (opts.carryChanges) {
        const root = this.agentDepsFactory().workspace.getRoot();
        try {
          if (!task.worktreePath || !root) throw new Error('it has no worktree to carry them into.');
          const { files } = await carryWorkingChanges(root, task.worktreePath);
          task.recentOutput.push(`[changes] carried ${files} file${files === 1 ? '' : 's'} from your tree`);
        } catch (err) {
          task.status = 'failed';
          task.error = `Could not start from your changes: ${err instanceof Error ? err.message : String(err)}`;
          task.endedAt = Date.now();
          this.broadcastUpdate();
          return task;
        }
      }
      if (task.issue) {
        const why = await this.attachIssue(task, task.issue, opts.prompt);
        if (why) {
          task.status = 'failed';
          task.error = `Could not start on issue #${task.issue}: ${why}`;
          task.endedAt = Date.now();
          this.broadcastUpdate();
          return task;
        }
      }
    }

    if (this.runningCount() >= MAX_RUNNING_TASKS) {
      task.queued = true;
      task.recentOutput.push(`[queue] waiting — ${MAX_RUNNING_TASKS} tasks are running`);
      this.waiting.push({ task, autoOpenPR: opts.autoOpenPR ?? false });
      this.broadcastUpdate();
      return task;
    }
    this.start(task, opts.autoOpenPR ?? false);
    return task;
  }

  private runningCount(): number {
    let n = 0;
    for (const t of this.tasks.values()) if (t.status === 'running') n++;
    return n;
  }

  private start(task: BackgroundTask, autoOpenPR: boolean): void {
    task.status = 'running';
    task.queued = undefined;
    task.startedAt = Date.now();
    this.broadcastUpdate();

    // Fire-and-forget — the agent runs asynchronously.
    const run = this.runTask(task, autoOpenPR)
      .catch((err) => {
        if (task.status === 'running') {
          task.status = 'failed';
          task.error = err instanceof Error ? err.message : String(err);
          task.endedAt = Date.now();
          this.broadcastUpdate();
        }
      })
      .finally(() => this.startWaiting());
    this.runs.set(task.id, run);
  }

  /** Settles once the task's run has finished everything it does after the
   *  model stops — the status says completed before its commit, check and
   *  acceptance are done. A task that never started is done already. */
  whenDone(id: string): Promise<void> {
    return this.runs.get(id) ?? Promise.resolve();
  }

  /** Fill the free slots from the queue; a task stopped while it waited is dropped. */
  private startWaiting(): void {
    this.waiting = this.waiting.filter((w) => w.task.status === 'pending');
    while (this.waiting.length > 0 && this.runningCount() < MAX_RUNNING_TASKS) {
      const next = this.waiting.shift()!;
      next.task.recentOutput.push('[queue] started');
      this.start(next.task, next.autoOpenPR);
    }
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

    // A task finished before its work was committed on completion, or one
    // whose worktree changed since, still has it only on disk — and the
    // worktree is removed below.
    const committed = await this.commitWork(task);
    if (committed) {
      throw new Error(`Nothing was merged and the task's worktree is kept: its changes could not be committed — ${committed}`);
    }

    if (await mergeInProgress(workspaceRoot)) {
      throw new Error('Your repository is in the middle of a merge of its own. Finish it or run `git merge --abort`, then merge this task.');
    }
    // Asked before the merge touches anything: a conflicting `git merge`
    // writes markers into the user's files and leaves them mid-merge.
    await this.checkConflicts(task);
    if (task.conflicts) {
      this.broadcastUpdate();
      const { base, files } = task.conflicts;
      throw new Error(
        `Merging ${task.branch} into ${base} would conflict in ${files.join(', ')}. Nothing was changed — let the task resolve it in its worktree, then merge.`
      );
    }

    // The task's branch is local: merging it needs no network, and a fetch
    // here failed the merge offline (and opened a sign-in window when the
    // remote's credentials had expired).
    const git = this.gitService.for(workspaceRoot);
    const before = (await git.raw(['rev-parse', 'HEAD'])).trim();
    try {
      await git.merge([task.branch]);
    } catch (err) {
      // The preflight could not run (old git) or the tree moved since: put the
      // user's branch back as it was. Not a merge of theirs — that was refused above.
      await git.raw(['merge', '--abort']).catch(() => undefined);
      throw new Error(`Nothing was merged and your branch is as it was: ${err instanceof Error ? err.message : String(err)}`);
    }
    task.landed = 'merged';
    task.conflicts = undefined;
    const after = (await git.raw(['rev-parse', 'HEAD']).catch(() => '')).trim();
    // A branch already contained in HEAD moves nothing, and there is nothing to undo.
    if (after && after !== before) task.merge = { from: before, to: after };
    this.broadcastUpdate();

    // The worktree's job is done once its branch is merged. Remove it so
    // isolated tasks don't leave a growing pile of sibling checkouts + stale
    // `git worktree list` entries on disk. Best-effort — a failed cleanup must
    // not fail the merge that already succeeded.
    await this.stopPreview(task.id);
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

  /**
   * Start the task's own dev server in its worktree and answer its URL, so
   * its work can be looked at running before it is merged. One per task: a
   * second ask answers the one already up. It stops when the worktree goes.
   */
  /**
   * Take a merged task's work back out of the user's branch — by NEW commits
   * (`git revert`), never by moving the branch back: whatever the user did
   * after the merge stays, and the undo is itself in the history and can be
   * undone. Refused while the user has changes of their own in the tree or a
   * merge of their own in progress; a revert that conflicts is aborted and
   * leaves the branch as it was.
   */
  async undoMerge(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.landed !== 'merged' || !task.merge) throw new Error('Only a task this app merged into your branch can be undone.');
    if (task.merge.undone) throw new Error('That merge was already undone.');
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) throw new Error('No workspace open; cannot undo.');
    const git = this.gitService.for(root);
    if (await mergeInProgress(root)) {
      throw new Error('Your repository is in the middle of a merge of its own. Finish it or run `git merge --abort`, then undo.');
    }
    const dirty = (await git.raw(['status', '--porcelain', '--untracked-files=no'])).trim();
    if (dirty) throw new Error('Your project has changes of its own. Commit them or put them aside first — undoing writes new commits.');
    const { from, to } = task.merge;
    const parents = (await git.raw(['rev-list', '--parents', '-n', '1', to])).trim().split(/\s+/);
    // A merge commit whose first parent is where the branch stood: revert it
    // as one. A fast-forward brought the task's own commits: revert those.
    const args = parents.length > 2 && parents[1] === from ? ['revert', '-m', '1', '--no-edit', to] : ['revert', '--no-edit', `${from}..${to}`];
    try {
      await git.raw(args);
    } catch (err) {
      await git.raw(['revert', '--abort']).catch(() => undefined);
      throw new Error(`Nothing was undone and your branch is as it was: ${err instanceof Error ? err.message : String(err)}`);
    }
    task.merge = { ...task.merge, undone: true };
    this.broadcastUpdate();
  }

  async previewTask(id: string): Promise<TaskPreviewResult> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (!task.worktreePath || !existsSync(task.worktreePath)) return { ok: false, code: 'no-copy', reason: 'This task has no worktree to run.' };
    const terminal = this.agentDepsFactory().terminal;
    if (!terminal.startBackground) throw new Error('This host cannot run a process in the background.');
    const running = this.previews.get(id);
    if (running && terminal.listBackground?.().some((s) => s.id === running.sessionId && s.running)) return { ok: true, url: running.url };
    const plan = await previewPlan(task.worktreePath);
    if (!plan.ok) return plan;
    const started = await terminal.startBackground(plan.command, task.worktreePath, PREVIEW_SETTLE_MS);
    const url = started.newUrls[0];
    if (!url) {
      terminal.stopBackground?.(started.id);
      const tail = started.output.trim().split('\n').slice(-3).join(' ').trim();
      return {
        ok: false,
        code: started.running ? 'no-address' : 'exited',
        reason: started.running
          ? `\`${plan.command}\` printed no address within ${PREVIEW_SETTLE_MS / 1000}s, so it was stopped.${tail ? ` It said: ${tail}` : ''}`
          : `\`${plan.command}\` exited.${tail ? ` It said: ${tail}` : ''}`,
        command: plan.command,
        ...(tail ? { detail: tail } : {}),
      };
    }
    this.previews.set(id, { sessionId: started.id, url });
    task.recentOutput.push(`[preview] ${plan.command} → ${url}`);
    this.broadcastUpdate();
    return { ok: true, url };
  }

  /** Where a task's worktree is on disk, to open a shell in: never taken from
   *  the renderer, which is only trusted with the id. */
  worktreeOf(id: string): string {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (!task.worktreePath || !existsSync(task.worktreePath)) throw new Error('This task has no worktree on disk any more.');
    return task.worktreePath;
  }

  /** Stop a task's dev server and wait until it is gone, so its worktree can
   *  be removed; nothing to stop is not an error. */
  async stopPreview(id: string): Promise<void> {
    const running = this.previews.get(id);
    if (!running) return;
    this.previews.delete(id);
    const stop = this.agentDepsFactory().terminal.stopBackground?.(running.sessionId);
    if (!stop) return;
    await Promise.race([stop.closed, new Promise<void>((resolve) => setTimeout(resolve, PREVIEW_STOP_MS).unref?.())]);
  }

  /**
   * Merge every task that is ready to merge on its own (`readyToMerge`),
   * oldest first, each through Merge's own conflict check. It stops at the
   * first that will not merge — later ones may depend on it, and the user
   * should see where it stopped — and says which and why.
   */
  async mergeReady(): Promise<{ merged: number; stoppedAt?: { taskId: string; reason: string } }> {
    const ready = [...this.tasks.values()]
      .filter((t) => readyToMerge(taskSummary(t)))
      .sort((a, b) => (a.endedAt ?? a.createdAt) - (b.endedAt ?? b.createdAt));
    let merged = 0;
    for (const t of ready) {
      try {
        await this.mergeTask(t.id);
        merged++;
      } catch (err) {
        return { merged, stoppedAt: { taskId: t.id, reason: err instanceof Error ? err.message : String(err) } };
      }
    }
    return { merged };
  }

  /**
   * Recommend one finished lane of an attempts race, with why — the working
   * model reading each lane's diff beside what the harness measured. The
   * user keeps; this only says which it would.
   */
  async judgeAttempts(group: string): Promise<{ taskId: string; why: string }> {
    const lanes = [...this.tasks.values()].filter((t) => t.attemptGroup === group && t.status === 'completed' && !!t.branch && !t.discarded);
    if (lanes.length < 2) throw new Error('There is nothing to compare: fewer than two attempts finished with work to keep.');
    const judged: JudgedLane[] = [];
    for (const t of lanes) {
      const { shortstat, diff } = await this.taskDiff(t.id);
      const facts = [shortstat];
      if (t.check?.status === 'pass') facts.push(`the project's checks pass (${t.check.stages.join(', ')})`);
      else if (t.check?.status === 'fail') facts.push(`the project's ${t.check.stage} check FAILS${t.check.errorCount ? ` (${t.check.errorCount} errors)` : ''}`);
      for (const r of t.acceptance ?? []) facts.push(`done-when \`${r.command}\`: ${r.status}`);
      if (t.usage) facts.push(`${t.usage.inputTokens + t.usage.outputTokens} tokens over ${t.usage.requests} requests`);
      judged.push({ taskId: t.id, diff, facts, ...(t.result ? { summary: t.result } : {}) });
    }
    const verdict = parseVerdict(await this.askModel(JUDGE_SYSTEM, buildJudgePrompt(lanes[0]!.prompt, judged)), judged.length);
    if (!verdict.ok) throw new Error(verdict.reason);
    return { taskId: judged[verdict.index]!.taskId, why: verdict.why };
  }

  /**
   * A question about a task's change, answered from its diff, brief and
   * summary by the working model — read-only: nothing is run or written,
   * and the task's own transcript is not touched.
   */
  async askAboutTask(id: string, question: string): Promise<string> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    const q = question.trim();
    if (!q) throw new Error('Ask something about the change.');
    if (q.length > MAX_TASK_NOTE_CHARS) throw new Error(`A question is at most ${MAX_TASK_NOTE_CHARS / 1024} KB.`);
    const { diff } = await this.taskDiff(id);
    return (await this.askModel(TASK_QUESTION_SYSTEM, taskQuestionPrompt(task.prompt, task.result, diff, q))).trim() || 'The model gave no answer.';
  }

  /**
   * One tool-less request to the working model — a judgment, a question, a
   * sentinel's patrol. It leaves the machine the way a turn does, through
   * `oneShotCompletion`: under the spend limit, redacted, one audit row
   * whatever happens, bounded in time. It used to stream the provider
   * directly and skipped all three, which a sentinel patrolling on a timer
   * made a way past the user's budget.
   */
  async askModel(system: string, user: string): Promise<string> {
    const deps = this.agentDepsFactory();
    const answer = await oneShotCompletion({
      system,
      user,
      asked: user,
      provider: deps.provider,
      model: deps.model,
      apiKey: deps.apiKey,
      maxTokens: ASK_MAX_TOKENS,
      timeoutMs: JUDGE_TIMEOUT_MS,
      ...(deps.privacy ? { privacy: deps.privacy } : {}),
      ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
      ...(deps.spendManager ? { spendManager: deps.spendManager } : {}),
    });
    if (!answer.ok) throw new Error(answer.reason);
    return answer.text;
  }

  /**
   * A failed or stopped task, asked for again: the same brief, mode and
   * target (pull request, issue, model, done-when), in a fresh worktree.
   * The old row stays — its log and any half-done worktree are the record of
   * what went wrong — and leaves Needs you.
   */
  async retryTask(id: string): Promise<BackgroundTask> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.status !== 'failed' && task.status !== 'aborted') throw new Error(`Only a failed or stopped task is retried (this one is ${task.status}).`);
    const asked = this.dispatched.get(id);
    const again: DispatchOpts = asked
      ? { ...asked, resumeTaskId: undefined, attemptGroup: undefined, planId: undefined, planNode: undefined }
      : {
          prompt: task.issue ? '' : task.prompt,
          mode: task.mode,
          isolateInWorktree: !!task.branch || task.mode !== 'ask',
          ...(task.pullRequest ? { pullRequest: task.pullRequest } : {}),
          ...(task.fixChecks ? { fixChecks: true } : {}),
          ...(task.reviewOnly ? { reviewOnly: true } : {}),
          ...(task.issue ? { issue: task.issue } : {}),
          ...(task.model ? { model: task.model } : {}),
          ...(task.acceptance ? { acceptance: task.acceptance.map((r) => r.command) } : {}),
        };
    const next = await this.dispatch(again);
    task.retried = true;
    task.recentOutput.push(`[retry] asked again as ${next.id.slice(0, 8)}`);
    this.broadcastUpdate();
    return next;
  }

  /**
   * A note to a task while it works — Cursor's background-agent follow-up.
   * It rides the agent's steering queue: read at the next step, or at once
   * when the model is mid-stream. The log shows it where it was said.
   */
  tellTask(id: string, text: string): void {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    const note = text.trim();
    if (!note) throw new Error('Write what the task should know.');
    if (note.length > MAX_TASK_NOTE_CHARS) {
      throw new Error(`A note to a running task is at most ${MAX_TASK_NOTE_CHARS / 1024} KB — send a follow-up for a new brief.`);
    }
    if (task.status !== 'running' || !task.agent) throw new Error('The task is not running — send it a follow-up instead.');
    if (!task.agent.enqueueUserInput(note)) throw new Error('The task is between turns — try again in a moment.');
    const line = `\n› ${note}\n`;
    task.recentOutput.push(line);
    if (task.recentOutput.length > 50) task.recentOutput.shift();
    if (!this.mainWindow.isDestroyed()) this.mainWindow.webContents.send(IPC.Background.Output, { id: task.id, line });
    this.broadcastUpdate();
  }

  /**
   * The task's changes written into the user's tree, uncommitted, for them
   * to review in Changes and commit as their own. The worktree and branch
   * stay: a follow-up can still build on them.
   */
  async applyTask(id: string, only?: readonly string[]): Promise<{ files: number }> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.status !== 'completed') throw new Error(`Task ${id} is not completed (status: ${task.status}).`);
    if (!task.branch) throw new Error(`Task ${id} was not run in an isolated worktree.`);
    if (task.pullRequest) throw new Error(prTaskMergeRefusal(task.pullRequest));
    const workspaceRoot = this.agentDepsFactory().workspace.getRoot();
    if (!workspaceRoot) throw new Error('No workspace open; cannot apply.');
    if (await mergeInProgress(workspaceRoot)) {
      throw new Error('Your repository is in the middle of a merge of its own. Finish it or run `git merge --abort`, then apply this task.');
    }
    // Anything still only on the worktree's disk is part of what it did.
    const committed = await this.commitWork(task);
    if (committed) throw new Error(`Nothing was applied: the task's changes could not be committed — ${committed}`);
    const { files, total } = await applyToTree(workspaceRoot, task.branch, only);
    // Only the whole change lands the task; after a part of it, the rest is
    // still there to apply or merge.
    if (files === total) {
      task.landed = 'applied';
      task.conflicts = undefined;
    }
    this.broadcastUpdate();
    return { files };
  }

  /**
   * Set a finished attempt aside: its worktree and its branch are removed,
   * the row and its transcript stay. What Keep does to the attempts it did
   * not keep — without it every best-of-N run left N-1 sibling checkouts and
   * `vellum/bg-*` branches behind.
   */
  async discardTask(id: string): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.status === 'running' || task.status === 'pending') {
      throw new Error(`Task ${id.slice(0, 8)} is still running; stop it before setting it aside.`);
    }
    const workspaceRoot = this.agentDepsFactory().workspace.getRoot();
    if (!workspaceRoot) throw new Error('No workspace open; cannot remove the attempt\'s worktree.');
    const git = this.gitService.for(workspaceRoot);
    await this.stopPreview(task.id);
    // A follow-up shares its source's worktree and branch: the first of them
    // set aside takes both, and the others find them already gone.
    if (task.worktreePath) {
      if (existsSync(task.worktreePath)) await git.raw(['worktree', 'remove', task.worktreePath, '--force']);
      task.worktreePath = undefined;
    }
    if (task.branch) {
      // Asked by output, not exit code: simple-git resolves a failure that printed nothing.
      const exists = (await git.raw(['branch', '--list', task.branch])).trim() !== '';
      if (exists) await git.raw(['branch', '-D', task.branch]);
      task.branch = undefined;
    }
    task.discarded = true;
    this.broadcastUpdate();
  }

  /**
   * Remove the worktrees and branches nothing needs any more: a task whose
   * work landed (merged, pushed, applied), one retried as another, a finished
   * review, and a failed or stopped one that produced nothing (no commit, a
   * clean tree). A failure with work in it is kept — it may be half the job.
   * A follow-up shares its source's worktree and branch, so one that another
   * live or unlanded task still uses is left alone. Rows stay.
   */
  async tidyWorktrees(): Promise<{ removed: number; kept: number }> {
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) throw new Error('No workspace open; there is nothing to tidy.');
    const git = this.gitService.for(root);
    const holds = (t: BackgroundTask): boolean => !!t.worktreePath || !!t.branch;
    const settled = (t: BackgroundTask): boolean => t.status !== 'running' && t.status !== 'pending';
    const done = (t: BackgroundTask): boolean => !!t.landed || !!t.retried || (!!t.reviewOnly && t.status === 'completed');
    const inUse = (t: BackgroundTask): boolean =>
      [...this.tasks.values()].some(
        (o) => o !== t && !o.discarded && (!settled(o) || !done(o)) && ((!!t.worktreePath && o.worktreePath === t.worktreePath) || (!!t.branch && o.branch === t.branch))
      );
    let removed = 0;
    let kept = 0;
    for (const t of this.tasks.values()) {
      if (t.discarded || !holds(t) || !settled(t)) continue;
      let empty = false;
      if (!done(t) && (t.status === 'failed' || t.status === 'aborted')) {
        empty = await this.producedNothing(t, root);
      }
      if (!done(t) && !empty) continue;
      if (inUse(t)) {
        kept++;
        continue;
      }
      try {
        await this.discardTask(t.id);
        removed++;
      } catch (err) {
        kept++;
        logger.warn(`[fleet] could not tidy task ${t.id.slice(0, 8)}:`, err instanceof Error ? err.message : String(err));
      }
    }
    // Entries for worktree folders deleted by hand.
    await git.raw(['worktree', 'prune']).catch(() => undefined);
    return { removed, kept };
  }

  /** No commit past where it started and nothing uncommitted: safe to drop. */
  private async producedNothing(task: BackgroundTask, root: string): Promise<boolean> {
    try {
      if (task.branch) {
        const ahead = (await this.gitService.for(root).raw(['rev-list', '--count', `${diffBaseFor(task)}..${task.branch}`])).trim();
        if (ahead !== '0') return false;
      }
      if (task.worktreePath && existsSync(task.worktreePath)) {
        const status = await this.gitService.for(task.worktreePath).raw(['status', '--porcelain']);
        if (status.trim()) return false;
      }
      return true;
    } catch {
      // Could not tell: keep it.
      return false;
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
          diff += `${TASK_DIFF_UNCOMMITTED_MARKER}${uncommitted}`;
        }
      } catch { /* worktree already removed — committed diff is the whole story */ }
    }

    const DIFF_CAP = 200 * 1024;
    if (diff.length > DIFF_CAP) {
      diff = `${diff.slice(0, DIFF_CAP)}${TASK_DIFF_TRUNCATED_NOTE}`;
    }
    return { branch: task.branch, shortstat: shortstat || 'no committed changes yet', diff };
  }

  /** A finished task's commits as a git bundle, for a machine that has no
   *  other way to reach this worktree (a runner's desktop). */
  async taskBundle(id: string): Promise<{ branch: string; bundle: Buffer }> {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No background task with id "${id}".`);
    if (task.discarded) throw new Error('This task was set aside: its worktree and branch are gone.');
    if (!task.branch) throw new Error(`Task ${id} was not run in an isolated worktree.`);
    if (task.status === 'running' || task.status === 'pending') {
      throw new Error('The task is still running — bring its branch over once it has finished.');
    }
    const workspaceRoot = this.agentDepsFactory().workspace.getRoot();
    if (!workspaceRoot) throw new Error('No workspace open.');
    return { branch: task.branch, bundle: await createBranchBundle(workspaceRoot, task.branch, diffBaseFor(task)) };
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
    // The failure that ended the turn. `sendMessage` resolves after a
    // provider refusal, a stuck tool or the wall clock — the agent reports
    // each as an `error` event — so without this a task that did nothing
    // was marked completed. Cleared by anything the model does afterwards:
    // one error (a failed auto-compaction) is reported and the loop goes on.
    let turnError: string | undefined;
    // A review's findings may be in its prose rather than its completion;
    // only a review keeps the whole text to look.
    let spoken = '';
    agent.on((e) => {
      if (task.reviewOnly && e.type === 'text-delta' && spoken.length < MAX_REVIEW_TEXT_CHARS) spoken += e.text;
      if (e.type === 'token-usage') {
        const u = task.usage ?? { requests: 0, inputTokens: 0, outputTokens: 0, model: deps.model };
        task.usage = { requests: u.requests + 1, inputTokens: u.inputTokens + e.inputTokens, outputTokens: u.outputTokens + e.outputTokens, model: u.model };
      }
      if (e.type === 'error') turnError = e.message;
      else if (e.type === 'text-delta' || e.type === 'tool-execute-start') turnError = undefined;
      if (e.type === 'tool-execute-start') {
        task.activity = taskActivity(e.name, e.input);
        this.broadcastUpdate();
      }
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
      const addendum =
        (this.briefAddenda.get(task.id) ?? '') +
        (task.acceptance ? acceptanceBrief(task.acceptance.map((r) => r.command)) : '');
      this.briefAddenda.delete(task.id);
      const source = this.briefSources.get(task.id);
      this.briefSources.delete(task.id);
      await agent.sendMessage(preamble + task.prompt + addendum, source ? { untrustedSource: source } : {});

      if (timeoutController.signal.aborted) {
        task.status = 'failed';
        task.error = `Timed out after ${this.timeoutMs / 60_000} minutes.`;
        task.endedAt = Date.now();
        if (task.acceptance) task.acceptance = notRun(task.acceptance, 'timed-out');
        this.broadcastUpdate();
        return;
      }

      if (task.status === 'aborted') {
        task.endedAt = Date.now();
        if (task.acceptance) task.acceptance = notRun(task.acceptance, 'stopped');
        this.broadcastUpdate();
        return;
      }

      if (turnError !== undefined) {
        task.status = 'failed';
        task.error = turnError;
        task.endedAt = Date.now();
        if (task.acceptance) task.acceptance = notRun(task.acceptance, 'failed');
        this.broadcastUpdate();
        notifyUser(this.mainWindow, 'Background task failed', task.prompt, { kind: 'task', taskId: task.id, failed: true });
        return;
      }

      task.status = 'completed';
      task.result = completionResult;
      task.endedAt = Date.now();
      if (task.reviewOnly) {
        await this.postReview(task, [spoken, completionResult ?? '']);
        this.broadcastUpdate();
        notifyUser(this.mainWindow, 'Pull request reviewed', task.prompt, { kind: 'task', taskId: task.id, failed: false });
        return;
      }
      // Marked before the commit, not after it: the commit broadcasts, and a
      // row reading "completed, no check" in that gap let Merge through
      // without the question a failing check asks (fleet-loop.test.ts).
      if (this.checker && task.worktreePath) task.check = { status: 'running' };
      // Onto the task's own branch, so Merge and Create PR have something to
      // carry. A failure keeps the work in the worktree; both buttons retry.
      const commitFailure = await this.commitWork(task);
      if (commitFailure) {
        if (task.check) task.check = { status: 'skipped', reason: 'its changes could not be committed', code: 'not-committed' };
      } else {
        await this.checkTask(task);
        await this.checkConflicts(task);
      }
      // After the commit: the files are the task's whether or not git took them.
      await this.runTaskAcceptance(task);

      if (autoOpenPR && task.branch && !commitFailure) {
        // The same path as the row's Create PR — it pushes first, which
        // `gh pr create` needs and this call used to skip.
        await this.openPRFor(task.id).catch((err: unknown) =>
          logger.warn('BackgroundManager: auto PR failed:', err instanceof Error ? err.message : String(err))
        );
      }

      this.broadcastUpdate();
      notifyUser(this.mainWindow, 'Background task finished', task.prompt, { kind: 'task', taskId: task.id, failed: false });
    } catch (err) {
      task.status = 'failed';
      task.error = err instanceof Error ? err.message : String(err);
      task.endedAt = Date.now();
      if (task.acceptance) task.acceptance = notRun(task.acceptance, 'failed');
      this.broadcastUpdate();
      notifyUser(this.mainWindow, 'Background task failed', task.prompt, { kind: 'task', taskId: task.id, failed: true });
    } finally {
      clearTimeout(timer);
      task.activity = undefined;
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
        'Dispatch again and choose Trust & Run to allow its setup commands ' +
        '(on a `vellum serve` host, which cannot ask: `vellum trust add`).';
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
    // What setup wrote (a lockfile, generated code) is not the task's work.
    const left = await recordSetupFootprint(task.worktreePath);
    if (left > 0) task.recentOutput.push(`[setup] left ${left} file${left === 1 ? '' : 's'} changed; not committed unless the task changes them`);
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
      await execFileAsync('git', prFetchArgs(n), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS, env: unattendedGitEnv(), windowsHide: true });
      return null;
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      if (e.killed) return `fetching it from origin took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s.`;
      return (e.stderr?.trim().split('\n').pop() || e.message || String(err)).trim();
    }
  }

  /**
   * The failing checks' logs, onto the task's brief (pr-task.ts). `gh pr
   * checks` exits 1 when a check failed — the very case this is for — so its
   * stdout is read off the rejection. The task runs without the logs when gh
   * cannot answer; the brief tells the model to read them itself.
   */
  private async attachFailingCheckLogs(task: BackgroundTask, n: number): Promise<void> {
    if (!task.worktreePath) return;
    const cwd = task.worktreePath;
    const gh = (args: string[]) =>
      execFileAsync('gh', args, { cwd, timeout: GIT_NETWORK_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 });
    const why = (err: unknown): string => {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      return e.killed
        ? `gh took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s`
        : (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
    };
    let stdout: string;
    try {
      stdout = (await gh(['pr', 'checks', String(n), '--json', CHECK_FIELDS])).stdout;
    } catch (err) {
      const partial = (err as { stdout?: string }).stdout;
      if (!checksOutputIsUsable(partial)) {
        task.recentOutput.push(`[github] could not read the checks on #${n}: ${why(err)}`);
        return;
      }
      stdout = partial!;
    }
    const failing = failingChecks(parseCheckRuns(stdout));
    if (failing.length === 0) {
      task.recentOutput.push(`[github] no check is failing on #${n} now`);
      return;
    }
    const entries = await Promise.all(
      failing.slice(0, MAX_CI_JOBS).map(async (check) => {
        if (!('jobId' in check)) {
          return { name: check.name, log: null, note: `not a GitHub Actions job, so gh cannot read its log (${check.description || check.link || 'no link'})` };
        }
        try {
          return { name: check.name, log: clipCiLog((await gh(ciLogArgs(check.jobId))).stdout) || null };
        } catch (err) {
          return { name: check.name, log: null, note: `its log could not be read: ${why(err)}` };
        }
      })
    );
    if (failing.length > MAX_CI_JOBS) {
      entries.push({ name: `${failing.length - MAX_CI_JOBS} more`, log: null, note: `failing too: ${failing.slice(MAX_CI_JOBS).map((c) => c.name).join(', ')}` });
    }
    this.briefAddenda.set(task.id, ciLogsBlock(entries));
    this.briefSources.set(task.id, `the CI logs of pull request #${n}`);
    task.recentOutput.push(`[github] read ${entries.filter((e) => e.log).length} failing check log(s) on #${n}`);
  }

  /**
   * The issue, onto the brief and into the row's title. Null when it could be
   * read; otherwise the reason, which fails the task — an issue task with no
   * issue in it would be a guess at what someone meant.
   */
  private async attachIssue(task: BackgroundTask, n: number, extra: string): Promise<string | null> {
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) return 'no workspace is open.';
    let stdout: string;
    try {
      stdout = (await execFileAsync('gh', issueViewArgs(n), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 })).stdout;
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      return e.killed
        ? `gh took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s`
        : (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
    }
    const issue = parseIssue(stdout);
    if (!issue) return 'gh did not answer with an issue.';
    if (issue.state !== 'OPEN') return `it is ${issue.state.toLowerCase()}.`;
    task.prompt = extra.trim() ? `${issueTaskTitle(issue)}\n\n${extra.trim()}` : issueTaskTitle(issue);
    this.briefAddenda.set(task.id, issueBlock(issue));
    this.briefSources.set(task.id, issueSource(n));
    task.recentOutput.push(`[github] read issue #${n}`);
    return null;
  }

  /**
   * What reviewers wrote on the pull request, onto the task's brief. The task
   * runs without it when gh cannot answer — it still has the chat's review or
   * reviews first — and the log says why it had to.
   */
  /** The PR's diff into a review's brief, as data. Null when read, else why not. */
  private async attachPullRequestDiff(task: BackgroundTask, n: number): Promise<string | null> {
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) return 'no workspace is open.';
    try {
      const { stdout } = await execFileAsync('gh', ['pr', 'diff', String(n)], {
        cwd: root,
        timeout: GIT_NETWORK_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
      });
      this.briefAddenda.set(task.id, reviewDiffBlock(n, stdout));
      this.reviewDiffs.set(task.id, stdout);
      // Whoever pushed it wrote the code; it arrives as data.
      this.briefSources.set(task.id, `the diff of pull request #${n}`);
      task.recentOutput.push(`[github] read the diff of #${n}`);
      return null;
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      return e.killed
        ? `gh took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s`
        : (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
    }
  }

  /**
   * Post a finished review's findings block on its pull request, as one
   * `--comment` review. Nothing when the block is empty or missing — the row
   * says which. The worktree is read-only work and goes afterwards.
   */
  private async postReview(task: BackgroundTask, texts: string[]): Promise<void> {
    const n = task.pullRequest!;
    const findings = extractFindings(texts);
    const root = this.agentDepsFactory().workspace.getRoot();
    if (findings === null) {
      task.review = { skipped: 'it ended without a findings block' };
    } else if (findings.length === 0) {
      task.review = { skipped: 'it found nothing' };
    } else if (!root || !task.worktreePath) {
      task.review = { skipped: 'the workspace closed before it could post' };
    } else {
      const head = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: task.worktreePath, timeout: GIT_NETWORK_TIMEOUT_MS })).stdout.trim();
      const bodyFile = path.join(os.tmpdir(), `vellum-review-${task.id}.md`);
      const payload = reviewPayload(n, head, findings, rightSideLines(this.reviewDiffs.get(task.id) ?? ''));
      try {
        let inline = 0;
        try {
          // On the lines first; GitHub refuses the whole review for one stray anchor.
          await fs.writeFile(bodyFile, JSON.stringify(payload));
          await execFileAsync('gh', reviewApiArgs(n, bodyFile), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS });
          inline = payload.comments.length;
        } catch (err) {
          logger.warn(`[fleet] inline review on #${n} refused, posting it as one comment:`, err instanceof Error ? err.message : String(err));
          await fs.writeFile(bodyFile, reviewCommentBody(n, head, findings));
          await execFileAsync('gh', reviewPostArgs(n, bodyFile), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS });
        }
        task.review = { posted: findings.length, ...(inline > 0 ? { inline } : {}) };
        task.recentOutput.push(`[github] posted ${findings.length} finding(s) on #${n}${inline > 0 ? `, ${inline} on their lines` : ''}`);
      } catch (err) {
        const e = err as { stderr?: string; message?: string };
        const why = (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
        task.review = { skipped: `gh could not post it: ${why}` };
      } finally {
        await fs.rm(bodyFile, { force: true });
      }
    }
    this.reviewDiffs.delete(task.id);
    if ('skipped' in task.review) task.recentOutput.push(`[github] nothing posted on #${n}: ${task.review.skipped}`);
    await this.discardTask(task.id).catch((err: unknown) =>
      logger.warn('BackgroundManager: review worktree cleanup failed:', err instanceof Error ? err.message : String(err))
    );
  }

  private async attachPullRequestFeedback(task: BackgroundTask, n: number): Promise<void> {
    if (!task.worktreePath) return;
    try {
      const { stdout } = await execFileAsync('gh', prFeedbackArgs(n), {
        cwd: task.worktreePath,
        timeout: GIT_NETWORK_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      });
      const feedback = formatPrFeedback(JSON.parse(stdout));
      if (feedback) {
        this.briefAddenda.set(task.id, prFeedbackBlock(feedback));
        this.briefSources.set(task.id, `review comments on pull request #${n}`);
      }
      task.recentOutput.push(feedback ? `[github] read the review feedback on #${n}` : `[github] no open review feedback on #${n}`);
    } catch (err) {
      const e = err as { killed?: boolean; stderr?: string; message?: string };
      const why = e.killed
        ? `gh took longer than ${GIT_NETWORK_TIMEOUT_MS / 1000}s`
        : (e.stderr?.trim().split('\n').filter(Boolean).pop() || e.message || String(err)).trim();
      task.recentOutput.push(`[github] could not read the review feedback on #${n}: ${why}`);
      logger.warn(`[fleet] PR #${n} feedback unavailable:`, why);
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
      await execFileAsync('git', plan.args, { cwd: task.worktreePath, timeout: GIT_NETWORK_TIMEOUT_MS, env: unattendedGitEnv(), windowsHide: true });
    } catch (err) {
      const msg = (err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err));
      throw new Error(
        /rejected|non-fast-forward|fetch first/i.test(msg)
          ? `Pull request #${n} has new commits since this task started, so the push was refused rather than overwrite them. Follow up on the task to rebase it.`
          : `Pushing to pull request #${n} failed: ${msg}`
      );
    }
    task.landed = 'pushed';
    this.broadcastUpdate();
    return { branch: plan.target };
  }

  /**
   * Commit what the task left in its worktree onto its branch. Null when
   * that worked or there was nothing to commit; otherwise git's reason, also
   * left on the task's output so the log says it.
   */
  private async commitWork(task: BackgroundTask): Promise<string | null> {
    if (!task.worktreePath || !task.branch || !existsSync(task.worktreePath)) return null;
    const outcome = await commitTaskWork(task.worktreePath, taskCommitSubject(task.prompt), taskCommitBody(task.result, task.id));
    if (outcome.kind === 'clean') return null;
    task.recentOutput.push(
      outcome.kind === 'committed'
        ? `[commit] ${outcome.files} file${outcome.files === 1 ? '' : 's'} committed on ${task.branch}`
        : `[commit] could not commit on ${task.branch}: ${outcome.reason}`
    );
    if (task.recentOutput.length > 50) task.recentOutput.shift();
    this.broadcastUpdate();
    return outcome.kind === 'failed' ? outcome.reason : null;
  }

  /**
   * Run the project's checks in the worktree over what the task changed, and
   * keep the answer on the task. Never throws: a check that cannot run is a
   * `skipped` with its reason, not a failed task.
   */
  private async checkTask(task: BackgroundTask): Promise<void> {
    if (!this.checker || !task.worktreePath || !task.branch) return;
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) return;
    task.check = { status: 'running' };
    this.broadcastUpdate();
    try {
      const touched = await this.changedFiles(task, root);
      task.check = touched.length === 0 ? { status: 'skipped', reason: 'it changed nothing', code: 'no-changes' } : await this.checker(task.worktreePath, touched);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      task.check = { status: 'skipped', reason: `the check could not run: ${detail}`, code: 'check-error', detail };
    }
    this.broadcastUpdate();
  }

  /**
   * Whether the task's branch still merges cleanly into the user's branch,
   * kept on the task so the row can say so before anyone presses Merge.
   * Never throws: a git that cannot answer leaves the last answer standing,
   * and Merge still undoes a merge that goes wrong.
   */
  private async checkConflicts(task: BackgroundTask): Promise<void> {
    if (!task.branch || task.pullRequest) return;
    const root = this.agentDepsFactory().workspace.getRoot();
    if (!root) return;
    try {
      const files = await mergeConflicts(root, task.branch);
      task.conflicts = files.length > 0 ? { base: await currentBranch(root), files } : undefined;
    } catch (err) {
      logger.warn('BackgroundManager: conflict check failed:', err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * The brief's `done:` commands, in the task's worktree (or the workspace,
   * for a task that ran there). Reported on the row, never sent back to the
   * model: whether a red line matters is the user's call. Never throws.
   */
  private async runTaskAcceptance(task: BackgroundTask): Promise<void> {
    if (!task.acceptance?.length) return;
    const cwd = task.worktreePath ?? this.agentDepsFactory().workspace.getRoot();
    if (!cwd) {
      task.acceptance = notRun(task.acceptance, 'no-folder');
      return;
    }
    const terminal = this.agentDepsFactory().terminal;
    task.acceptance = await runAcceptance(
      task.acceptance.map((r) => r.command),
      cwd,
      (command, dir, opts) => terminal.run(command, dir, opts),
      (results) => {
        task.acceptance = results;
        this.broadcastUpdate();
      }
    );
  }

  /** Repo-relative paths the task's branch changed against its base. */
  private async changedFiles(task: BackgroundTask, root: string): Promise<string[]> {
    if (!task.branch) return [];
    const names = await this.gitService.for(root).raw(['diff', '--name-only', `${diffBaseFor(task)}...${task.branch}`]);
    return names.split('\n').map((l) => l.trim()).filter(Boolean);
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
    const committed = await this.commitWork(task);
    if (committed) throw new Error(`The task's changes could not be committed, so there is no pull request to open — ${committed}`);
    // A branch with no commits of its own cannot be a pull request; gh says
    // so in a line nobody saw, and the row used to guess "not signed in".
    if (root) {
      const ahead = Number((await this.gitService.for(root).raw(['rev-list', '--count', `HEAD..${task.branch}`])).trim());
      if (ahead === 0) throw new Error(`The task changed nothing on ${task.branch}, so there is nothing to open a pull request from.`);
    }
    // gh pr create needs the branch on the remote — push first (idempotent).
    const cwd = task.worktreePath ?? root ?? process.cwd();
    try {
      await execFileAsync('git', ['push', '-u', 'origin', task.branch], { cwd, timeout: GIT_NETWORK_TIMEOUT_MS, env: unattendedGitEnv(), windowsHide: true });
    } catch (err) {
      throw new Error(
        `Pushing ${task.branch} failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const opened = await this.tryOpenPR(task);
    if ('error' in opened) throw new Error(opened.error);
    task.prUrl = opened.url;
    this.broadcastUpdate();
    return opened.url;
  }

  /** gh's own reason on failure, never a guess at one. */
  private async tryOpenPR(task: BackgroundTask): Promise<{ url: string } | { error: string }> {
    try {
      await execFileAsync('gh', ['--version'], { timeout: GIT_NETWORK_TIMEOUT_MS });
    } catch {
      logger.warn('BackgroundManager: gh CLI not found; skipping PR creation.');
      return { error: 'The GitHub CLI (gh) is not installed, so the pull request could not be opened.' };
    }

    const root = this.agentDepsFactory().workspace.getRoot();
    // Unlisted files are said to be unlisted, not reported as none.
    const files = root ? await this.changedFiles(task, root).catch(() => null) : null;
    const title = taskPrTitle(task.prompt);
    const body = taskPrBody({
      taskId: task.id,
      prompt: task.prompt,
      result: task.result,
      files,
      check: task.check,
      ...(task.issue ? { closesIssue: task.issue } : {}),
    });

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
    return taskDeps(this.agentDepsFactory(), task, this.toolsFor);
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
