/**
 * Shared types — used by both main and renderer. Keep this file free of
 * any Node-only or browser-only imports; it must compile in both contexts.
 */

/* ============================================================
   License / entitlements                                      */
/* ============================================================ */

export type Tier = 'free' | 'pro' | 'max';

/**
 * What a paid tier actually buys — and what it deliberately does not.
 *
 * No entitlement gates a MODEL. Every tier reaches every provider with the
 * user's own keys, because that is the product's premise and a paid tier that
 * rations model access would be selling back the thing the user already pays
 * their provider for. The old list gated the fleet, the codebase map and the
 * reviewer behind Pro: all three run on the user's own machine against the
 * user's own key, so the lock cost a local feature and earned nothing.
 *
 * What is left is what actually costs us to run — a server holding state
 * between someone's machines — plus the controls an organisation, not a
 * person, asks for.
 */
export type Entitlement =
  /** Settings, memory and permission rules follow the account between machines. */
  | 'cloud-sync'
  /** Chats are kept server-side and can be picked up on another machine. */
  | 'chat-archive'
  /** Reach a `vellum serve` runner through the account instead of a tunnel. */
  | 'remote-relay'
  /** Org policy, SSO, shared permission rules, audit export. */
  | 'org-controls';

export const ENTITLEMENTS: Record<Tier, Entitlement[]> = {
  free: [],
  pro: ['cloud-sync', 'chat-archive', 'remote-relay'],
  max: ['cloud-sync', 'chat-archive', 'remote-relay', 'org-controls'],
};

/** A config file from another agent app that Vellum can adopt — surfaced by
 *  the settings-import flow (e.g. migrate CLAUDE.md → AGENTS.md). */
export interface ImportCandidate {
  id: string;
  label: string;
  detail: string;
  source: string;
  target: string;
}

export interface LicensePayload {
  tier: Tier;
  email: string;
  machineId?: string;
  /** ms epoch — time of issue. */
  issuedAt: number;
  /** ms epoch — 1 year from issue typically. */
  expiresAt: number;
  seatId: string;
}

/**
 * Where a sign-in has got to.
 *
 * Sign-in is optional and buys nothing that affects the agent — every model,
 * provider and tool works on the free tier with the user's own keys. The
 * account carries the TIER, so a paid one is recognised on a second machine.
 */
export type AccountPhase =
  /** No sign-in in progress. */
  | { phase: 'idle' }
  /** Waiting for the person to approve in their browser. */
  | { phase: 'waiting'; userCode: string; verificationUri: string; expiresAt: number }
  /** Approved, and the license verified against the key built into this app. */
  | { phase: 'done'; email: string; tier: Tier }
  /** Gave up, was cancelled, or the server refused. */
  | { phase: 'error'; message: string };

/**
 * Who is signed in on this machine, for display only.
 *
 * Deliberately NOT part of LicensePayload: that payload is signed and is what
 * the app enforces a tier from, and a display name is neither a claim worth
 * signing nor one worth verifying. The avatar is stored as a data URI because
 * the renderer's CSP is `img-src 'self' data: blob:` — a Google URL would be
 * blocked, and widening the policy for a profile picture is not a trade worth
 * making.
 */
export interface AccountProfile {
  email: string;
  name: string | null;
  /** data: URI, or null when the account has no avatar or it could not be fetched. */
  avatar: string | null;
  tier: Tier;
}

/** What the renderer needs to draw the account surfaces: the handshake, and who is signed in. */
export interface AccountSnapshot {
  phase: AccountPhase;
  profile: AccountProfile | null;
}

export interface LicenseStatus {
  tier: Tier;
  payload: LicensePayload | null;
  gracePeriod: boolean;
}

export type ModeId = 'ask' | 'agent' | 'design' | 'debug';

/* ============================================================
   Project DNA (Phase 15C)
   Structural fingerprint of a workspace — naming conventions,
   style guide, test setup, stack, deploy config, and recent
   commit patterns. Scanned on demand, cached in userData.
   ============================================================ */

/** Structural fingerprint of a workspace — mirrors DNAScanner's ProjectDNA. */
// ── Project brain ────────────────────────────────────────────────────────────

/** The five sections of `.vellum/brain/`. */
export type BrainSectionId = 'map' | 'seams' | 'decisions' | 'danger' | 'commands' | 'pitfalls' | 'symbols';

export interface BrainSectionStatus {
  section: BrainSectionId;
  claims: number;
  /** Claims whose anchored line changed under them. */
  stale: number;
  generatedAt: number;
  /** Which model wrote the section; null for the deterministic ones. */
  model: string | null;
  /** Why a section is empty, when it is. */
  note: string | null;
}

/** One claim as the Marginalia panel shows it: the sentence, where it was drawn from, and whether that line moved. */
export interface BrainClaimView {
  text: string;
  path: string | null;
  line: number | null;
  stale: boolean;
}

export interface BrainSectionView {
  section: BrainSectionId;
  generatedAt: number;
  model: string | null;
  note: string | null;
  claims: BrainClaimView[];
}

export interface BrainStatus {
  exists: boolean;
  sections: BrainSectionStatus[];
  staleTotal: number;
}

/** What a build would read, shown before the user pays for it. */
export interface BrainBuildEstimate {
  /** Files the MODEL will read. Can be empty while the build still does work:
   *  the map, the symbol index and the commands are all deterministic. */
  targets: string[];
  approxInputTokens: number;
  /** Files the deterministic half will survey. Zero means there is genuinely
   *  nothing here, and the button says so instead of offering a build. */
  files: number;
  model: string | null;
  /** True when no provider is configured — tier 0 still runs. */
  deterministicOnly: boolean;
}

export interface BrainBuildReport {
  deterministicOnly: boolean;
  model: string | null;
  /** Claims the model made, and the ones that survived the anchor gate. */
  offered: number;
  kept: number;
  sections: BrainSectionStatus[];
}

export interface ProjectDNA {
  scannedAt: number;
  workspaceRoot: string;
  naming: {
    files: 'camelCase' | 'kebab-case' | 'snake_case' | 'PascalCase' | 'mixed';
    components: 'PascalCase' | 'camelCase' | 'mixed';
    variables: 'camelCase' | 'snake_case' | 'mixed';
  };
  tests: {
    framework: 'jest' | 'vitest' | 'mocha' | 'jasmine' | 'pytest' | 'none';
    location: 'co-located' | 'separate' | 'mixed';
    pattern: string;
  };
  style: {
    indent: 'tab' | '2-space' | '4-space';
    semicolons: 'always' | 'never' | 'mixed';
    quotes: 'single' | 'double' | 'mixed';
    trailingComma: 'all' | 'none' | 'es5';
    lineLength: number;
  };
  stack: {
    primaryLanguage: string;
    framework?: string;
    buildTool?: string;
    packageManager: 'npm' | 'pnpm' | 'yarn' | 'bun';
    runtime?: string;
  };
  deploy: {
    hasGitHubActions: boolean;
    hasDockerfile: boolean;
    hasVercel: boolean;
    hasNetlify: boolean;
    cisays: string[];
  };
  recentPatterns: {
    fixCommitsCount: number;
    refactorCommitsCount: number;
    featCommitsCount: number;
    topFiles: { path: string; commitCount: number }[];
  };
  notes: string[];
}

/* ============================================================
   Skill engine (Phase 16A)                                   */
/* ============================================================ */

export interface SkillArgumentDef {
  name: string;
  description?: string;
  default?: string;
}

/**
 * A command the HARNESS runs for a skill, not the model.
 *
 * A skill that says "run the audit and paste the output" is a sentence the
 * model can skip, mistype, or claim it ran. A check is the same command with
 * the decision taken away: the harness runs it and the output arrives as a
 * result. `when` says at which of the two moments it fires.
 */
export interface SkillCheck {
  /** Shell command. `$VELLUM_SKILL_DIR` and `$VELLUM_TOUCHED_FILES` expand. */
  run: string;
  /** Shown with the output so a failing check names itself. */
  name?: string;
  /** 'load' rides on run_skill's result; 'turn-end' runs after a turn that
   *  wrote files the skill covers; 'both' does both. Default: 'turn-end'. */
  when?: 'load' | 'turn-end' | 'both';
}

/**
 * A tool that exists only while its skill is loaded.
 *
 * The global registry is capped at 20 because tool definitions are billed on
 * every request and selection accuracy falls past that. A skill's tools are
 * not in the registry: they are added to the session that loaded the skill
 * and cost nothing in any other one.
 */
export interface SkillToolDef {
  name: string;
  description: string;
  /** Shell template; `{{var}}` tokens come from the call's input. */
  command?: string;
  /** JSON-schema `properties`/`required` for the call. */
  input_schema?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface SkillFrontmatter {
  name: string;
  description: string;
  paths?: string[];
  'disable-model-invocation'?: boolean;
  'allowed-tools'?: string[];
  context?: 'fork';
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  arguments?: SkillArgumentDef[];
  /** Commands the harness runs for this skill. */
  checks?: SkillCheck[];
  /** Tools this skill adds to a session that loads it. */
  tools?: SkillToolDef[];
  /** The procedure as numbered steps. Extracted from the body's `## N.`
   *  headings when the author does not write them out. */
  steps?: string[];
}

/** Full skill entry — used on the IPC boundary for get/save. */
export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  source: 'built-in' | 'user' | 'workspace';
  /** Absolute path to SKILL.md. */
  path: string;
  frontmatter: SkillFrontmatter;
  rawBody: string;
}

/* ============================================================
   Agent profile management — .vellum/agents/<name>.md         */
/* ============================================================ */

/**
 * Serialisable agent definition — mirrors the `AgentDef` shape that
 * `agent-defs.ts` loads from `.vellum/agents/<name>.md` files. The
 * renderer's AgentsTab consumes this via IPC.
 */
export interface AgentDef {
  name: string;
  description: string;
  /** ModeId at runtime; typed as string here so the shared layer
   *  doesn't pull in the ModeId union just for serialisation. */
  mode: string;
  tools: string[];
  model: string;
  instructions: string;
  source: 'builtin' | 'user' | 'project';
  /** Absolute path to the .md file, or null for builtins. */
  path: string | null;
}

/**
 * Payload for `IPC.Agents.Save`. Mirrors the AgentDef frontmatter the
 * loader parses, plus a `scope` field that picks the destination dir
 * (`project` → `<workspace>/.vellum/agents/`, `user` → `~/.vellum/agents/`).
 * The renderer's `AgentsTab` collects this from the inline editor.
 */
export interface AgentSavePayload {
  /** Filename stem AND the resolved subagent_type id. */
  name: string;
  /** One-line "when to use this agent" — surfaces to the model. */
  description: string;
  /** Underlying mode id (any ModeId); the loader validates and falls
   *  back to 'agent' on unknown values. Typed as string here so renderer
   *  doesn't have to import the ModeId union. */
  mode: string;
  /** Comma-separated tool allowlist. Empty string = inherit mode default. */
  tools: string;
  /** `inherit` | `fast` | a literal model id. Default `inherit`. */
  model: string;
  /** Free-form system-prompt body, written below the frontmatter. */
  instructions: string;
  /** `project` writes to the current workspace; `user` writes to home. */
  scope?: 'project' | 'user';
}

/** Serialisable summary of a SkillEntry — safe to cross the IPC boundary. */
export interface SkillSummary {
  id: string;
  name: string;
  description: string;
  source: 'built-in' | 'user' | 'workspace';
  /** Glob array from frontmatter.paths — empty means not path-scoped. */
  paths: string[];
  /** True when the skill defines at least one argument in frontmatter. */
  hasArguments: boolean;
  /** When true the skill is slash-invocable only (no agent tool exposure). */
  disableModelInvocation: boolean;
}

/* ============================================================
   Background task manager (Phase 20B)                        */
/* ============================================================ */

export type BackgroundTaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted';

export interface BackgroundTaskSummary {
  id: string;
  prompt: string;
  mode: ModeId;
  status: BackgroundTaskStatus;
  /** Linked transcript chat (archived — reachable from the task row, not
   *  the sidebar list). Absent on tasks from before transcripts existed. */
  chatId?: string;
  /** Epoch ms when the task was created. */
  createdAt: number;
  /** Epoch ms when the task transitioned to running. */
  startedAt?: number;
  /** Epoch ms when the task reached a terminal state. */
  endedAt?: number;
  /** Branch the worktree is checked out on (only when isolated). */
  branch?: string;
  /** PR URL if one was opened automatically. */
  prUrl?: string;
  /** The pull request a `/fix-pr` task fixes. Such a task is pushed to that
   *  PR, never merged here and never opened as a PR of its own. */
  pullRequest?: number;
  /** Last N lines of streamed output. */
  recentOutput?: string[];
  /** Error message if status is 'failed'. */
  error?: string;
  /** The project's own checks, run in the task's worktree once it finished. */
  check?: TaskCheck;
  /** Set when the task is one of N attempts at the same brief. */
  attemptGroup?: string;
  /** The model it ran on, when it was not the dispatcher's. */
  model?: string;
  /** The attempt was set aside: its worktree and branch are gone. */
  discarded?: boolean;
  /** Where the task's work went: merged into the user's branch, or pushed
   *  to the pull request it fixes. Absent while it is still waiting on them. */
  landed?: 'merged' | 'pushed' | 'applied';
  /** Its merge can be taken back out of the branch (`undoMerge`). */
  undoable?: boolean;
  /** Its merge was taken back out: reverted by new commits, the history kept. */
  undone?: boolean;
  /** The brief's `done:` commands and what each said in the worktree. */
  acceptance?: AcceptanceResult[];
  /** The task plan step this task is (TaskPlan.id, TaskPlanNode.id). */
  planId?: string;
  planNode?: string;
  /** The GitHub issue it fixes; its pull request closes it. */
  issue?: number;
  /** Merging it into `base` would conflict in these files, as of the last
   *  look (on finishing, and on every Merge). Absent when it merges cleanly
   *  or nobody could tell. */
  conflicts?: { base: string; files: string[] };
  /** What its agent sent the provider, summed from its own requests. */
  usage?: TaskUsage;
  /** An unattended review of `pullRequest` (the `pr-auto-review` automation). */
  reviewOnly?: boolean;
  /** What that review posted on GitHub: its finding count, or why it posted nothing. */
  review?: { posted: number; inline?: number } | { skipped: string };
  /** Waiting for a free slot: the fleet runs a few tasks at once. */
  queued?: boolean;
  /** Asked for again as a new task; this row is the record of the failure. */
  retried?: boolean;
  /** The step it is on while it runs: the tool and the few short fields a
   *  row can say it with (path, command, reason — never a file's content). */
  activity?: TaskActivity;
  /** The chat it was dispatched from: shown above that chat's composer. */
  originChatId?: string;
}

/** What a clicked OS notification opens: the task it was about. */
export type NotificationTarget =
  | { kind: 'task'; taskId: string; failed: boolean }
  | { kind: 'remote-task'; runner: string; taskId: string }
  /** The sentinel proposed something: its section, opened. */
  | { kind: 'sentinel' }
  /** A runner's sentinel did: that runner's section, unfolded. */
  | { kind: 'remote-sentinel'; runner: string };

export interface TaskActivity {
  tool: string;
  input: Record<string, string>;
}

/** A task's model requests, as its agent reported them. `inputTokens` is
 *  every prompt token billed, cache included (the provider usage contract). */
export interface TaskUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** The model the requests went to, for pricing. */
  model: string;
}

/**
 * One `done:` command's verdict (shared/acceptance.ts), run by the harness in
 * the task's worktree after the model finished. `not-run` says why it never
 * got an answer — the task failed, or the app closed first.
 */
export type AcceptanceResult =
  | { command: string; status: 'pending' }
  | { command: string; status: 'running' }
  | { command: string; status: 'pass'; exitCode: 0 }
  | { command: string; status: 'fail'; exitCode: number | null; tail: string }
  | { command: string; status: 'not-run'; reason: string; code?: AcceptanceNotRunCode };

/**
 * Why a done-when line did not run, as a code the interface words in the
 * reader's language; `reason` keeps the English for logs, the CLI and a
 * runner older than the code.
 */
export type AcceptanceNotRunCode = 'app-closed' | 'timed-out' | 'stopped' | 'failed' | 'no-folder';

/** Why a finished task was not checked, the same way: `detail` carries the error text, `stage` the stage. */
export type CheckSkipCode = 'off' | 'nothing-applies' | 'no-dependencies' | 'stage-error' | 'no-changes' | 'not-committed' | 'check-error';

/**
 * A finished task's verification, run in its worktree — the evidence the
 * Merge button is pressed on. `skipped` always says why ("no node_modules"),
 * because an unchecked task must not read as a passing one.
 */
export type TaskCheck =
  | { status: 'running' }
  | { status: 'pass'; stages: VerifyStage[] }
  | { status: 'fail'; stage: VerifyStage; errorCount: number | null }
  | { status: 'skipped'; reason: string; code?: CheckSkipCode; stage?: VerifyStage; detail?: string };

/** What the Browser tab's "open in your browser" got back. A refusal always
 *  says why, so the button never fails without a word. */
export type ExternalOpenResult = { opened: true } | { opened: false; reason: string };

/* ============================================================
   Automations — the user's own scheduled fleet tasks           */
/* ============================================================ */

/**
 * When an automation runs. `daily.at` is local wall-clock time, `HH:MM`;
 * `on-commit` is the bound repository's HEAD moving on the same branch.
 */
export type AutomationTrigger =
  | { kind: 'every'; minutes: number }
  | { kind: 'daily'; at: string }
  | { kind: 'on-commit' }
  /** Unanswered review feedback on one of the user's open pull requests. */
  | { kind: 'pr-review' }
  /** Failing checks on one of the user's open pull requests. */
  | { kind: 'pr-checks' }
  /** The user's own `@vellum <request>` comment on one of their open pull requests. */
  | { kind: 'pr-mention' }
  /** A new push to one of the user's open pull requests: reviewed, findings posted. */
  | { kind: 'pr-auto-review' }
  /** An open issue carrying this label: each one is fixed once, by a task
   *  whose pull request closes it. */
  | { kind: 'issue-label'; label: string };

/** The modes an automation may run in: the fleet runs it unattended, so
 *  design (a screenshot loop someone watches) is not one of them. */
export type AutomationMode = 'agent' | 'ask' | 'debug';

export interface Automation {
  id: string;
  name: string;
  prompt: string;
  trigger: AutomationTrigger;
  mode: AutomationMode;
  enabled: boolean;
  createdAt: number;
  /** When it was created or last turned on. The schedule never reaches back
   *  before it, so turning a daily report on at 15:00 does not run it at once
   *  for the 09:00 it was off for. */
  armedAt: number;
}

/**
 * What Preview answered. A refusal the user can act on is a result with a
 * code the interface words; `reason` is its English, `detail` what the dev
 * server printed last. Only a host fault (no such task, no background
 * runner) still throws.
 */
export type TaskPreviewResult =
  | { ok: true; url: string }
  | { ok: false; code: TaskPreviewRefusal; reason: string; command?: string; detail?: string };
export type TaskPreviewRefusal = 'no-copy' | 'no-manifest' | 'no-script' | 'no-dependencies' | 'no-address' | 'exited';

/** no-folder: nothing was open to run in; task-failed: the task it started failed; could-not-start: the dispatch refused. */
export type AutomationErrorKind = 'no-folder' | 'task-failed' | 'could-not-start';

/** An automation as the list shows it: what it is, and what it last did. */
export interface AutomationView extends Automation {
  /** Next scheduled run; null for `on-commit` and for a disabled one. */
  nextRunAt: number | null;
  lastRunAt?: number;
  /** The fleet task the last run dispatched. */
  lastTaskId?: string;
  /** Why the last run could not start, in words. */
  lastError?: string;
  /** What kind of failure that was, for the interface to word; `lastError` is its English (and the task's own message). */
  lastErrorKind?: AutomationErrorKind;
  /** A run's task is still going — the next one waits for it. */
  running: boolean;
}

/** What the form sends: an automation without the fields the store owns. */
export interface AutomationDraft {
  id?: string;
  name: string;
  prompt: string;
  trigger: AutomationTrigger;
  mode: AutomationMode;
  enabled: boolean;
}

export type AutomationSaveResult = { ok: true; automation: AutomationView } | { ok: false; reason: string };

/* ============================================================
   Sentinel — a standing goal for the bound project            */
/* ============================================================ */

/** Whether the sentinel starts the tasks it proposes, or waits for a yes. */
export type SentinelStartTier = 'auto' | 'ask';
/** What happens to a sentinel task that finished green: wait for the user,
 *  merge it into the checked-out branch, or open a pull request for it. */
export type SentinelFinishTier = 'ask' | 'merge' | 'pr';
/** What a proposal was drawn from. Every source but `goal` can go quiet
 *  after the user keeps turning it down. */
export type SentinelSource = 'goal' | 'issue' | 'checks' | 'marker';
export type SentinelDismissReason = 'not-needed' | 'wrong' | 'later';
/** Why the sentinel left something for the user: a pull request only they push to, a path it
 *  must never touch, checks not green / not run / not passed, nothing changed, or a finish or
 *  start that failed (the detail says git's or the fleet's reason). */
export type SentinelHeldCode = 'pull-request' | 'never-touch' | 'not-green' | 'checks-not-run' | 'checks-not-passed' | 'nothing-changed' | 'finish-failed' | 'start-failed';
/** `undone`: it landed, and the owner took it back out — the strongest no. */
/** `sent`: handed to a runner to do there — this machine no longer follows it. */
export type SentinelOutcome = 'landed' | 'published' | 'discarded' | 'failed' | 'undone' | 'sent';
/** A goal the bound repository plainly invites (sentinel/goal-ideas.ts). */
export type SentinelGoalIdea = 'tests' | 'types' | 'lint' | 'readme';
/** What a patrol reads: git's log and markers, gh's issues and red checks. */
export type SentinelSignal = 'commits' | 'issues' | 'checks' | 'markers';

export interface SentinelConfig {
  /** What the owner wants this repository to become, in their words. */
  goal: string;
  enabled: boolean;
  everyMinutes: number;
  start: SentinelStartTier;
  finish: SentinelFinishTier;
  /** Globs no sentinel task may change; one that does never finishes on its own. */
  neverTouch: string[];
  /** What a patrol reads besides the commits: a source left out is never asked. */
  looksAt: SentinelLookable[];
}

export type SentinelLookable = 'issues' | 'checks' | 'markers';

export interface SentinelProposal {
  id: string;
  title: string;
  brief: string;
  reason: string;
  source: SentinelSource;
  /** `issue#12` or `pr#7` when it answers one; null otherwise. */
  ref: string | null;
  /** `done:` commands the task is judged by. */
  done: string[];
  createdAt: number;
  state: 'open' | 'started' | 'dismissed';
  taskId?: string;
  startedBy?: 'sentinel' | 'user';
  /** The runner it was sent to, when it runs there. */
  runner?: string;
  dismissReason?: SentinelDismissReason;
  outcome?: SentinelOutcome;
  /** Why a green task was left for the user instead of finished, in English (logs, history). */
  held?: string;
  /** The same, as a code the interface words in the reader's language; `heldDetail` fills it in. */
  heldCode?: SentinelHeldCode;
  heldDetail?: string;
  settledAt?: number;
}

export interface SentinelPatrol {
  at: number;
  result: 'proposed' | 'nothing-new' | 'waiting' | 'failed';
  /** How many were proposed, or why nothing was. */
  detail: string;
  /** Signal sources that could not answer (gh signed out, not a repository). */
  unavailable: SentinelSignal[];
}

export interface SentinelView {
  root: string | null;
  /** Null until the user gives this project a goal. */
  config: SentinelConfig | null;
  /** Open and running ones first, then the most recent settled. */
  proposals: SentinelProposal[];
  lastPatrol: SentinelPatrol | null;
  patrolling: boolean;
  nextPatrolAt: number | null;
  /** Sources the user has turned down often enough that they are not proposed. */
  muted: SentinelSource[];
  /** The last seven days, counted over everything it kept — not only what the view carries. */
  week: SentinelWeek;
  /** Where the project stands against the goal, in the model's one sentence, and when it said so. */
  progress: { text: string; at: number } | null;
  /** Why it is not starting or finishing work right now: the user is working. */
  waitingOn: SentinelHold | null;
  /** Resting until then: no patrol, nothing started or finished on its own. Null when awake. */
  restingUntil: number | null;
}

/** A chat of the user's is running, or their tree has changes of its own. */
export type SentinelHold = 'chat' | 'changes';

export interface SentinelWeek {
  proposed: number;
  started: number;
  /** Merged into the project, or sent for review as a pull request. */
  landed: number;
  skipped: number;
  /** Patrols that cost a model call — an unchanged repository costs none. */
  asked: number;
}

export type SentinelSaveResult = { ok: true; view: SentinelView } | { ok: false; reason: string };

/** What the user changed in a proposal before starting it. */
export interface SentinelProposalEdit {
  brief?: string;
  done?: string[];
}

/** One thing done to a runner's sentinel (`/v1/sentinel…` on that runner). */
export type RunnerSentinelCall =
  | { action: 'save'; config: Partial<SentinelConfig> }
  | { action: 'patrol' }
  | { action: 'start'; id: string; edit?: SentinelProposalEdit }
  | { action: 'dismiss'; id: string; reason: SentinelDismissReason }
  | { action: 'unmute'; source: SentinelSource };

/**
 * One step of a task plan (shared/task-plan.ts): a fleet task with its own
 * brief and `done:` bar. `parent` is the step it builds on — its worktree is
 * cut from that step's branch — so the plan is a TREE, and siblings run side
 * by side.
 */
export interface TaskPlanNode {
  id: string;
  title: string;
  brief: string;
  parent: string | null;
  done: string[];
}

export interface TaskPlan {
  id: string;
  /** What the user asked for, as they asked it. */
  request: string;
  nodes: TaskPlanNode[];
  createdAt: number;
  /** The model that drafted it, for the review card. */
  draftedBy?: string;
}

/** Lessons a landed task left for the project brain, awaiting the user's
 *  yes (main/brain/lessons.ts). Each claim quotes a line of the code as it
 *  is now. */
export interface PendingLessons {
  taskId: string;
  /** The task's first line. */
  title: string;
  at: number;
  lessons: Array<{
    section: 'pitfalls' | 'decisions';
    claim: { text: string; anchor: { path: string; line: number; hash: string } | null; stale: boolean };
  }>;
}

export type TaskPlanDraftResult = { ok: true; plan: TaskPlan } | { ok: false; reason: string };

export interface BackgroundDispatchRequest {
  prompt: string;
  mode: ModeId;
  isolate: boolean;
  autoPr: boolean;
  branch?: string;
  /** Follow-up: reuse the worktree + branch of this finished task instead of
   *  creating a new one — "continue where that task left off". */
  resumeTaskId?: string;
  /** Fix this pull request: the worktree is cut from its head. */
  pullRequest?: number;
  /** With `pullRequest`: fix its failing CI checks, whose logs ride in the
   *  brief, rather than its review findings. */
  fixChecks?: boolean;
  /** Commands that say the task is done, run in its worktree when it ends. */
  acceptance?: string[];
  /** A step of a task plan (TaskPlan.id, TaskPlanNode.id). */
  planId?: string;
  planNode?: string;
  /** One of N attempts at the same task, each in its own worktree; the
   *  group id ties them together for comparison. */
  attemptGroup?: string;
  /** Run on this model of the active provider instead of the dispatcher's. */
  model?: string;
  /** Fix this GitHub issue: it is read at dispatch into the brief (as data)
   *  and the task's pull request closes it. `prompt` is then extra instructions. */
  issue?: number;
  /** Start the task from the user's uncommitted work, carried into its
   *  worktree (background/carry-changes.ts); their tree is not touched. */
  carryChanges?: boolean;
}

/* ============================================================
   Subagent dispatch (Phase 14D)                              */
/* ============================================================ */

export type SubagentStatus = 'pending' | 'running' | 'completed' | 'aborted' | 'error';

/** Serialisable snapshot of a SubagentSession — the agent ref is stripped. */
export interface SubagentSummary {
  id: string;
  /** The `new_task` tool_use id that spawned this subagent (when known) —
   *  lets the renderer attach the subagent row beneath that tool card. */
  parentToolId?: string;
  /** The dispatched `subagent_type` — an agent-definition name. */
  agentType: string;
  prompt: string;
  /** Underlying mode the subagent ran in (drives tool capabilities). */
  mode: ModeId;
  /** Model the subagent actually ran on. */
  model: string;
  status: SubagentStatus;
  result?: string;
  error?: string;
  startedAt: number;
  endedAt?: number;
}

// ── Semantic index ────────────────────────────────────────────────────────────

export type IndexState = 'idle' | 'running' | 'paused' | 'error';

export interface IndexProgress {
  state: IndexState;
  current: number;
  total: number;
  rate?: number;
}

export interface IndexStatus {
  count: number;
  progress: IndexProgress;
  /**
   * The embedder the pipeline is ACTUALLY running with, or null when it has
   * none.
   *
   * Not the stored setting: with nothing saved the embedder is derived from
   * the provider keys that already exist, and a stored config that can no
   * longer be built (a key was removed) leaves none at all. Those are
   * different facts, and only this one explains why `search_code` reports
   * itself unavailable — which it once did forever, on a machine that had
   * never touched OpenAI, with the reason in a log line nobody reads.
   */
  embedder: { name: string; model: string } | null;
  /**
   * Why the last pass did not run, or null.
   *
   * `IPC.Index.Error` is a broadcast, and the panel that shows it opens
   * long after boot — so the message that explains an empty index was
   * sent to a channel nobody was on. The state survived, the reason did
   * not. Same reading as `CliMcpSummary.failure`: a reader must be able
   * to tell "nothing indexed" from "nothing could be indexed, and here
   * is why".
   */
  lastError: string | null;
  /**
   * The embedding account answered that it cannot pay, and no walk has
   * succeeded since: `search_code` is matching words, not meaning. Said in
   * Needs you, because the Settings row it also shows in is not open.
   */
  accountRefused: boolean;
}

export type EmbedderProvider = 'openai' | 'openrouter' | 'voyage' | 'ollama' | 'local';

export interface EmbedderConfig {
  provider: EmbedderProvider;
  modelId?: string;
  apiKey?: string;
  ollamaUrl?: string;
}

/** Snippet entry — VSCode-compat format with optional language scope. */
export interface SnippetEntry {
  id: string;
  prefix: string;
  description: string;
  scope?: string[];
  body: string;
  /** Where it came from. `extension` is a `.vsix`'s own snippet file,
   *  parsed by `snippets/vscode-snippets.ts`; it ranks below both of the
   *  others, since a third party must not shadow what the user wrote. */
  source: 'user' | 'workspace' | 'extension';
}

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

/**
 * Structured render payload a tool can attach to its result. Rides the
 * tool-execute-end event to the renderer as a side-channel — it is NEVER
 * sent to the provider (the tool_result block carries only text) and is not
 * persisted, so history-replayed cards fall back to text parsing. Lets the
 * UI render rich views from structure instead of regex-parsing tool text
 * (which silently breaks whenever the output format drifts).
 */
export type ToolDisplaySeverity = 'error' | 'warning' | 'info' | 'hint';

export type ToolDisplay =
  | {
      kind: 'diagnostics';
      /** Short source label for the header badge, e.g. "tsc" / "eslint". */
      source: string;
      rows: Array<{
        file: string;
        line: number;
        /** Absent when the producer has none — the LSP pre-flight's
         *  `PreviewDiagnostic` carries line and text, and a column would
         *  have to be invented. The row prints `file:line` without it. */
        col?: number;
        severity: ToolDisplaySeverity;
        message: string;
        code?: string;
      }>;
      /** True when the tool capped the list (e.g. first 50 of many). */
      truncated?: boolean;
    }
  | {
      kind: 'search-results';
      groups: Array<{ file: string; matches: Array<{ line: number; preview: string }> }>;
      total: number;
    }
  | {
      kind: 'file-tree';
      /** Workspace-relative paths; directories carry a trailing '/'. */
      entries: string[];
      truncated?: boolean;
    }
  | {
      kind: 'web-search';
      hits: Array<{ title: string; url: string; snippet: string }>;
      engine?: string;
    }
  | {
      /** Inline screenshot preview (take_screenshot). UI-only — the model
       *  receives its own copy through the tool_result images channel. */
      kind: 'image';
      mediaType: string;
      base64: string;
      caption?: string;
      /** Absolute path to the FULL-RESOLUTION PNG on disk. `base64` is the
       *  downscaled JPEG the model receives and the card shows; opening the
       *  card should show what was actually captured, not a 1200px re-encode
       *  of it. Absent for captures that were never written to disk. */
      path?: string;
    };

/**
 * The provider failures a turn can end on that the chat words for the reader
 * and answers with one action. `agent/provider-error.ts` classifies; the
 * renderer's error row reads it. Anything else (an abort, an unknown shape)
 * carries no kind and is shown as the message it is.
 */
/**
 * What the harness had to repair in a model's output (main/telemetry/
 * model-habits.ts). A value, so the renderer's labels and main's prompt lines
 * are both keyed on one list.
 */
export const REPAIR_KINDS = [
  /** A closing tool's argument wrapped in its own XML tag (`…</result>`). */
  'tag-wrapped-args',
  /** A tool call typed in the text in the chat template's syntax. */
  'typed-tool-call',
  /** attempt_completion's JSON written into the reply instead of called. */
  'completion-leak',
  /** A tool's argument object written into the reply; nothing ran. */
  'arg-leak',
  /** Reply text AND attempt_completion in one message: the answer twice. */
  'said-twice',
  /** Output cut at the length limit and continued by the harness. */
  'cut-off',
] as const;
export type RepairKind = (typeof REPAIR_KINDS)[number];

/** One model's repair record on this machine, for the model report. */
export interface ModelHabitRow {
  model: string;
  turns: number;
  /** Every kind with a count, commonest first. */
  repairs: Array<{ kind: RepairKind; count: number; rate: number; inPrompt: boolean }>;
}

export const PROVIDER_ERROR_KINDS = [
  'auth',
  'billing',
  'rate-limit',
  'model-not-found',
  'bad-request',
  'provider-error',
  'local-only',
] as const;
export type ProviderErrorKind = (typeof PROVIDER_ERROR_KINDS)[number];

export function isProviderErrorKind(kind: string): kind is ProviderErrorKind {
  return (PROVIDER_ERROR_KINDS as readonly string[]).includes(kind);
}

export type AgentEvent =
  | { type: 'turn-started' }
  | { type: 'message-start' }
  | { type: 'text-delta'; text: string }
  /** Post-stream correction: replace an exact trailing segment of the turn's
   *  streamed text (leaked textual tool JSON) with `replace`. */
  | { type: 'text-replace-tail'; find: string; replace: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-use-start'; id: string; name: string }
  | { type: 'tool-input-delta'; id: string; partialJson: string }
  | { type: 'tool-use-stop'; id: string; finalInput: Record<string, unknown> }
  | { type: 'tool-execute-start'; id: string; name: string; input: Record<string, unknown> }
  | {
      type: 'tool-execute-end';
      id: string;
      name: string;
      result: string;
      isError: boolean;
      /** 'fault' = the tool failed; 'refusal' = the harness declined on purpose
       *  (read-before-edit, keyboard prompt); 'exit' = the command ran and
       *  returned non-zero. Only the first is the harness's own failure. */
      errorKind?: 'fault' | 'refusal' | 'exit';
      display?: ToolDisplay;
    }
  | { type: 'tool-output-chunk'; id: string; chunk: string }
  | { type: 'turn-end'; stopReason: string; final?: boolean }
  | { type: 'token-usage'; inputTokens: number; outputTokens: number; cacheReadTokens?: number }
  | { type: 'error'; message: string; errorKind?: ProviderErrorKind; provider?: string }
  | { type: 'aborted' }
  | { type: 'user-injected'; text: string }
  | { type: 'failover'; provider: string; providerName: string; model: string }
  /**
   * The harness made room in the context between two steps: `pruned` cleared
   * old tool output (no model call; `forgottenFiles` must be read again before
   * they are edited), `summarised` replaced older turns with a summary and kept
   * the last `keptTurns` word for word.
   */
  | { type: 'context-compacted'; kind: 'pruned' | 'summarised'; beforeTokens: number; afterTokens: number; keptTurns: number; forgottenFiles?: number };

export interface ModelMetadataMsg {
  id: string;
  displayName: string;
  contextWindow: number;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  supportsFunctionCalling: boolean;
  supportsParallelToolUse: boolean;
  /** Whether the model accepts image input, as the provider states it.
   *  Undefined only while a provider's model list has not been fetched. */
  supportsVision?: boolean;
  freeTier?: boolean;
}

export interface UiState {
  mode: ModeId;
  provider: ProviderId;
  model: string;
  configuredProviders: ProviderId[];
  workspaceRoot: string | null;
  busy: boolean;
}

export interface InitState extends UiState {
  version: string;
}

/**
 * Serialisable content block for the rich send-message IPC path.
 * Mirrors a subset of providers/types.ts ContentBlock; only the shapes
 * that can travel over the IPC boundary (no Node-only types).
 */
export type RichContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

/* ============================================================
   Workspace / file tree                                         */
/* ============================================================ */

export interface FileTreeEntry {
  /** File or directory name (basename only). */
  name: string;
  /** Path relative to workspace root, using POSIX separators. */
  path: string;
  type: 'file' | 'dir';
  /** Present only when the directory has been expanded; lazily loaded. */
  children?: FileTreeEntry[];
}

/* ============================================================
   Editor tabs                                                   */
/* ============================================================ */

export interface EditorOpenedFile {
  /** Path relative to workspace root, POSIX separators. */
  path: string;
  /** UTF-8 file content. */
  content: string;
  /** Monaco language id derived from extension (e.g. 'typescript',
   *  'json', 'markdown'). 'plaintext' fallback. */
  language: string;
  /** True if the file is too large for the renderer to safely edit;
   *  Monaco still mounts but in read-only mode. */
  readOnly?: boolean;
}

/* ============================================================
   Diff approval (tool-driven write preview)                     */
/* ============================================================ */

/* ============================================================
   Architecture rules engine (Phase 25A)
   Workspace-level constraints validated at diff approval.
   ============================================================ */

export type ArchRuleKind = 'layer' | 'naming' | 'forbidden-import' | 'required-import' | 'custom';

export interface ArchRuleViolation {
  ruleId: string;
  ruleKind: ArchRuleKind;
  severity: 'error' | 'warning' | 'info';
  /** Workspace-relative POSIX path. */
  path: string;
  line?: number;
  message: string;
}

export interface ArchLayerDef {
  name: string;
  paths: string[];
  canCall?: string[];
}

export interface ArchNamingDef {
  pattern: 'PascalCase' | 'camelCase' | 'kebab-case' | 'snake_case' | 'UPPER_SNAKE';
  appliesTo: string;
  target: 'filename' | 'export' | 'class' | 'function';
}

export interface ArchForbiddenImportDef {
  source: string;
  forbidden: string;
}

export interface ArchRequiredImportDef {
  source: string;
  mustImport: string;
}

export interface ArchRule {
  id: string;
  kind: ArchRuleKind;
  description: string;
  layers?: ArchLayerDef[];
  naming?: ArchNamingDef;
  forbiddenImport?: ArchForbiddenImportDef;
  requiredImport?: ArchRequiredImportDef;
  custom?: string;
  severity: 'error' | 'warning' | 'info';
}

export interface ArchitectureConfig {
  rules: ArchRule[];
}

/**
 * The rules AND why they are off, when they are.
 *
 * An empty rule set means two different things — a project that declares none,
 * and a file that failed to parse, which switches every rule off in silence.
 * The config alone cannot tell them apart, so nothing that carries it does.
 */
export interface ArchitectureLoaded {
  config: ArchitectureConfig;
  error: string | null;
}

export interface DiffRequestPayload {
  /** Correlation id — renderer echoes in DiffResponse so main can
   *  resolve the right pending tool promise. */
  id: string;
  /** Workspace-relative path the tool wants to write. */
  path: string;
  /** Current on-disk content. Empty string for new files. */
  current: string;
  /** Proposed new content the agent wants to write. */
  proposed: string;
  /** Optional human-readable reason from the model (e.g.
   *  "Adding hero section per your request"). */
  reason?: string;
  /** 'create' | 'overwrite' | 'patch' — purely informational, drives
   *  the overlay's header copy. */
  kind: 'create' | 'overwrite' | 'patch';
  /** Architecture rule violations detected against proposed content (Phase 25A). */
  violations?: ArchRuleViolation[];
  /** Chat the requesting agent belongs to — with parallel sessions a
   *  BACKGROUND turn can raise the overlay; this tells the user whose
   *  diff they are looking at. */
  sourceChatId?: string;
  /** Where this write lands when it is NOT inside the bound workspace:
   *  'scratch' = the app's own directory (no folder open), 'outside' = a path
   *  elsewhere on disk. Absent for ordinary in-root writes. An 'outside' write
   *  is never auto-approved, whatever the permission mode. */
  scope?: 'scratch' | 'outside';
}

export type DiffDecision = 'apply' | 'reject' | 'edit';

/** Broadcast from main when a tracked file changes on disk while a diff
 *  request for that path is pending in the approval overlay. */
export interface DiffExternalChangePayload {
  /** Matches the id of the active DiffRequestPayload. */
  id: string;
  /** Absolute or workspace-relative path, same form as DiffRequestPayload.path. */
  path: string;
}

export interface DiffResponsePayload {
  id: string;
  decision: DiffDecision;
  /** Present only when decision === 'edit' — the user's manually
   *  edited version that should land instead of the agent's proposal. */
  edited?: string;
  /** True when the user clicked "Force apply" after the external-change
   *  warning banner — the write tool should note it overwrote an external edit. */
  externalChangeOverride?: boolean;
  /** Feedback that rides back to the agent with the decision: on 'reject' the
   *  user's redirect note ("do it this way instead"), on 'edit' an account of
   *  what the reviewer changed (a partial hunk apply names the dropped hunks
   *  so the next turn doesn't re-send them). */
  instruction?: string;
}

/* ============================================================
   Terminal sessions                                             */
/* ============================================================ */

export interface TerminalProfile {
  id: string;
  /** Display name shown in the UI (e.g. 'PowerShell', 'zsh'). */
  name: string;
  /** Executable path or name (e.g. 'powershell.exe', '/bin/zsh'). */
  shell: string;
  args?: string[];
  env?: Record<string, string>;
  /** Override the workspace cwd for this profile. */
  cwd?: string;
  /** When true, this is a built-in detected profile (not user-created). */
  builtin?: boolean;
}

export interface TerminalCreateOpts {
  /** Working directory; defaults to workspace root. */
  cwd?: string;
  /** Initial dimensions; defaults to 80×24. */
  cols?: number;
  rows?: number;
  /** Pretty title shown in the tab bar. */
  title?: string;
  /** When true, the session is reserved for the agent's
   *  `execute_command` tool and shouldn't show in the user's tab list
   *  unless they explicitly switch to "show all". */
  agent?: boolean;
  /** Profile id to launch. If provided, shell/args/env are taken from
   *  the profile; `cwd` in the profile is used when no cwd is given here. */
  profileId?: string;
}

export interface TerminalSessionMeta {
  id: string;
  title: string;
  cwd: string;
  cols: number;
  rows: number;
  agent: boolean;
  /** Only set on the meta returned by `attach`: the rolling output tail to
   *  replay into the fresh xterm after a renderer reload. */
  replay?: string;
}

export interface TerminalOutputChunk {
  id: string;
  /** Raw bytes from pty (or stdout/stderr) as a UTF-8 string. */
  data: string;
}

export interface TerminalExitEvent {
  id: string;
  /** Exit code; null when killed by signal. */
  code: number | null;
  signal?: string;
}

/* ============================================================
   Context engineering (auto-compact + inspector)               */
/* ============================================================ */

/** Categories that consume model context. Used both for the
 *  Inspector grouping and for compact-time eviction priority. */
export type ContextCategory =
  | 'system'      // system prompt
  | 'claudemd'    // CLAUDE.md hierarchy + path-scoped rules
  | 'files'       // open editor tab content snapshots in context
  | 'tools'       // tool result history
  | 'turns'       // user/assistant message turns
  | 'memory';     // pinned memory entries

export interface ContextSection {
  /** Stable id — for selection state, mute toggles. */
  id: string;
  /** Human-readable label ("System prompt", "src/main/index.ts"). */
  label: string;
  category: ContextCategory;
  /** Estimated tokens. Per-provider tokenizer used. */
  tokens: number;
  /** When true the section is visually marked but still counted —
   *  Phase 4 only paints UI state; future phases may exclude from
   *  the prompt entirely. */
  muted?: boolean;
  /** Short single-line preview shown in the Inspector row. */
  preview?: string;
  /** Optional sub-rows (e.g., individual files under "files"). */
  children?: ContextSection[];
  /** Human-readable reason this section is in context. Surfaced as
   *  tooltip in the Inspector. */
  reason?: string;
  /** Last access timestamp in ms since epoch (for implicit decay). */
  lastAccessed?: number;
  /** Decay weight 0..1 (1 = fresh, 0 = effectively forgotten).
   *  Computed as 1 - (daysSinceTouched / 14) clamped to [0, 1]. */
  decayWeight?: number;
}

export interface ContextBreakdown {
  /** Total tokens estimated as currently in the next request. */
  current: number;
  /** Hard ceiling from the model's `contextWindow`. */
  max: number;
  /** Provider + model the breakdown was computed against. */
  provider: ProviderId;
  model: string;
  sections: ContextSection[];
  /**
   * Fill ratio (0..1) at which auto-compact will fire FOR THIS WINDOW.
   *
   * Not a constant. Auto-compact has an absolute ceiling as well as a ratio,
   * so on a model declaring a very large window it fires far below 0.75 — a
   * 1,000,000-token declaration compacts at 0.15. This is the effective point
   * (`autoCompactRatioFor`), because a meter drawing the flat threshold told
   * the reader "16% used, calm" at the moment the harness compacted.
   */
  autoCompactAt: number;
  /** True while a compact pass is mid-flight. */
  compacting: boolean;
}

export interface CompactRequest {
  /** Optional steering directive — preserved through the
   *  summary so the model keeps its focus area intact. */
  focus?: string;
  reason: 'auto' | 'manual' | 'hook';
  /** When `reason === 'auto'`, the percent that triggered. */
  threshold?: number;
}

export interface CompactProgress {
  stage: 'preparing' | 'summarising' | 'rebuilding' | 'done';
  percent: number;
  /** Free-text label rendered next to the progress bar. */
  label: string;
}

export interface CompactResult {
  beforeTokens: number;
  afterTokens: number;
  /** How many recent turns were preserved verbatim. */
  preservedTurns: number;
  /** The compaction summary that replaced older turns. */
  summary: string;
  /** ms the compaction ran for. */
  durationMs: number;
}

/* ============================================================
   Memory (auto + manual entries Vellum learns about projects)   */
/* ============================================================ */

export type MemoryType = 'user' | 'feedback' | 'project' | 'reference';

export interface MemoryEntry {
  id: string;             // filename slug
  name: string;           // short title
  description: string;    // one-liner shown in UI + index
  type: MemoryType;
  body: string;           // full markdown content
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryIndex {
  workspaceRoot: string | null;
  entries: Pick<MemoryEntry, 'id' | 'name' | 'description' | 'type' | 'pinned' | 'updatedAt'>[];
}

/* ============================================================
   Path-scoped rules                                             */
/* ============================================================ */

export interface RuleEntry {
  id: string;             // filename
  name: string;           // from frontmatter
  description: string;
  /** Glob array. Empty means "load unconditionally". */
  paths: string[];
  /** Markdown body shown to the model. */
  body: string;
  /** Whether the rule is currently active (paths matched something
   *  the agent has touched this session). UI hint only. */
  active?: boolean;
  updatedAt: number;
}

/* ============================================================
   CLAUDE.md cascade                                             */
/* ============================================================ */

export type ClaudeMdSource = 'global' | 'ancestor' | 'project' | 'local' | 'subdir' | 'imported';

export interface ClaudeMdFragment {
  /** Absolute path of the file. */
  path: string;
  source: ClaudeMdSource;
  /** Raw markdown body after @-include resolution. */
  body: string;
  /** Token count of the body (estimated). */
  tokens: number;
}

export interface ClaudeMdLoaded {
  fragments: ClaudeMdFragment[];
  /** Total tokens consumed by the cascade. */
  totalTokens: number;
}

/* ============================================================
   Hooks system — event-driven automation                       */
/* ============================================================ */

/**
 * Derived from `HOOK_EVENTS` rather than written beside it. A union cannot be
 * iterated, so every surface that OFFERS an event kept its own array — and
 * `HookEvent[]` rejects a name the union lacks while saying nothing about a
 * name the array lost.
 */
import { HOOK_EVENTS, type HookEvent } from './hook-events';
import type { ReasoningEffort } from './reasoning-effort';

export { HOOK_EVENTS };
export type { HookEvent };

export type HookHandlerKind = 'command' | 'http' | 'prompt' | 'mcp_tool';

export interface HookCommandHandler {
  type: 'command';
  /** Shell command. Receives JSON on stdin, may emit JSON on stdout.
   *  Exit code 2 → action blocked. Exit code 0 → allowed. */
  command: string;
  /** Working directory; defaults to workspace root. */
  cwd?: string;
  /** Env passthrough. */
  env?: Record<string, string>;
  /** Timeout ms. Default 10_000. */
  timeoutMs?: number;
}

export interface HookHttpHandler {
  type: 'http';
  url: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface HookPromptHandler {
  type: 'prompt';
  /** Prompt template; runs through a cheap model. Output yes/no. */
  prompt: string;
  /** Model id; default haiku/4o-mini fallback. */
  model?: string;
  /** Provider id override. */
  provider?: ProviderId;
}

export interface HookMcpToolHandler {
  type: 'mcp_tool';
  /** Server::tool reference, e.g. "filesystem::read_file". */
  ref: string;
  /** Args passed to the MCP tool. */
  args?: Record<string, unknown>;
}

export type HookHandler =
  | HookCommandHandler
  | HookHttpHandler
  | HookPromptHandler
  | HookMcpToolHandler;

export interface HookConfig {
  id: string;
  name: string;
  description?: string;
  event: HookEvent;
  /** Regex matcher for tool names / event payloads.
   *  Empty string = wildcard. */
  matcher: string;
  enabled: boolean;
  handler: HookHandler;
}

export interface HookExecutionResult {
  hookId: string;
  outcome: 'allow' | 'block' | 'transform' | 'error' | 'noop';
  /** Block reason (when outcome='block'). */
  reason?: string;
  /** Transformed input (when outcome='transform' — Phase 8+ feature). */
  transformedInput?: Record<string, unknown>;
  durationMs: number;
}

/* ============================================================
   Diagnostics (Monaco markers bridged to agent tool)           */
/* ============================================================ */

export interface Diagnostic {
  /** Workspace-relative path. */
  path: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  col: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  /** Optional code from the language service (e.g. TS error number). */
  code?: string;
}

/** Request payload: main → renderer asking for current Monaco markers. */
export interface DiagnosticsRequestPayload {
  /** UUID correlating the matching response. */
  id: string;
  /** When set, restrict to markers whose resource URI contains this string. */
  pathFilter?: string;
}

/** Response payload: renderer → main. */
export interface DiagnosticsResponsePayload {
  id: string;
  markers: Diagnostic[];
  /** How many files the answer covers — the editor's open models. Zero with a
   *  real answer means the surface is there and has nothing open, which is a
   *  different fact from a clean workspace and is said differently. */
  inspectedFiles?: number;
}

/* ── Rail browser — the agent driving the tab the user is looking at ───── */

/** Everything the `browser` tool can ask the rail's webview to do. */
export type RailBrowserAction =
  | 'navigate'
  | 'click'
  | 'type'
  | 'press'
  | 'scroll'
  | 'read'
  | 'screenshot'
  | 'eval'
  | 'wait_for'
  | 'back'
  | 'forward'
  | 'reload'
  | 'state';

export interface RailBrowserRequestPayload {
  /** UUID correlating the matching response. */
  id: string;
  action: RailBrowserAction;
  /** navigate: the URL, already checked by assertAgentViewable. */
  url?: string;
  /** click / type / wait_for / read: a CSS selector. */
  selector?: string;
  /** type: the text to enter. press: the key name. */
  text?: string;
  /** read: html instead of visible text. */
  html?: boolean;
  /** scroll: pixels, or 'top' / 'bottom' via a negative/huge value. */
  y?: number;
  /** eval: the expression to evaluate in the page. */
  expression?: string;
  /** wait_for / navigate: how long to wait before giving up. */
  timeoutMs?: number;
}

export interface RailBrowserResponsePayload {
  id: string;
  ok: boolean;
  /** Why it failed, in words the model can act on. */
  error?: string;
  url?: string;
  title?: string;
  /** read / eval: what the page returned. */
  text?: string;
  /** screenshot: JPEG, base64, already downscaled. */
  base64?: string;
  width?: number;
  height?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
}

/* ============================================================
   Git status (file tree decoration)                          */
/* ============================================================ */

/** Single-char status codes mirroring simple-git's StatusResult.files[].index / .working_dir. */
export type GitFileStatus = 'M' | 'A' | 'D' | 'U' | 'R' | '??';

export interface GitStatusFile {
  /** Workspace-relative path, POSIX separators. For renames, this is the destination path. */
  path: string;
  status: GitFileStatus;
}

export interface GitStatusSummary {
  /** Current branch name; 'HEAD' when detached. */
  branch: string;
  /** Commits ahead of upstream; 0 when unknown. */
  ahead: number;
  /** Commits behind upstream; 0 when unknown. */
  behind: number;
  files: GitStatusFile[];
}

/** A configured remote: the name a push targets and where it points. */
export interface GitRemote {
  name: string;
  url: string;
}

/** Who git will author commits as. Either field may be missing — git refuses
 *  to commit without both, and that refusal is the thing this reports early. */
export interface GitIdentity {
  name: string | null;
  email: string | null;
}

/** GitHub credential state. `tokenSource` says WHERE the credential came
 *  from, because revoking it is a different action for each. */
export interface GitHubAuth {
  cliInstalled: boolean;
  login: string | null;
  tokenSource: 'gh' | 'pat' | null;
  scopes: string[];
}

/**
 * Everything needed to answer "can this machine talk to git and to GitHub,
 * and as whom" — the four independent failures (no binary, no identity, no
 * remote, no credential) kept apart so the UI can name the one that applies.
 */
export interface GitConnection {
  gitAvailable: boolean;
  gitVersion: string | null;
  identity: GitIdentity;
  isRepo: boolean;
  branch: string | null;
  /** e.g. `origin/main`, or null when the branch tracks nothing. */
  upstream: string | null;
  ahead: number;
  behind: number;
  remotes: GitRemote[];
  github: GitHubAuth;
}

/** A commit this branch has and its upstream does not. */
export interface OutgoingCommit {
  hash: string;
  subject: string;
  author: string;
  /** Author time, epoch ms. */
  ts: number;
}

/**
 * The unpushed end of the branch. `upstream: null` means the branch tracks
 * nothing — which is a different state from "tracks something and is in
 * sync", and the panel says so rather than showing an empty list.
 */
export interface OutgoingCommits {
  upstream: string | null;
  commits: OutgoingCommit[];
}

/** One repository from the signed-in user's GitHub account. */
export interface GhRepoSummary {
  nameWithOwner: string;
  description: string | null;
  isPrivate: boolean;
  defaultBranch: string;
  /** HTTPS clone URL. */
  url: string;
  pushedAt: string;
}

/**
 * A recommended MCP server, shipped with the app. Installing one writes an
 * `mcp.json` entry — the secret it needs is named, never inlined, so the
 * config stays safe to commit.
 */
export interface McpCatalogEntry {
  id: string;
  name: string;
  description: string;
  /** Who publishes the server — shown so an unofficial one cannot pose. */
  publisher: string;
  homepage: string;
  command: string;
  args: string[];
  /** Env vars the server needs, mapped to the SecretStore key that fills them.
   *  The value written to mcp.json is the `${...}` placeholder, not the secret. */
  secretEnv?: Record<string, string>;
  tags: string[];
}

/** Single-line inline blame annotation returned by git:blame-line. */
export interface BlameLineResult {
  commitHash: string;
  author: string;
  /** ISO-8601 author date. */
  authorTime: string;
  /** First 72 characters of the commit summary. */
  summary: string;
}

/* ============================================================
   Workspace search                                            */
/* ============================================================ */

export interface SearchOpts {
  pattern: string;
  regex?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  /** Glob patterns to include (e.g. ["**\/*.ts"]). Empty = all files. */
  include?: string[];
  /** Glob patterns to exclude. */
  exclude?: string[];
  /** Max total matches; default 200. */
  maxMatches?: number;
}

/**
 * What a search actually covered. `searchFiles` returns only the matches, so
 * a caller that needs to know it got a partial answer asks for this instead —
 * silence about truncation is how a caller comes to believe 100 matches are
 * all of them.
 */
export interface SearchOutcome {
  matches: SearchMatch[];
  /** True when the match cap stopped the scan before the files ran out. */
  hitMatchCap: boolean;
  /** Files left unscanned because the file cap was reached; 0 when it wasn't. */
  filesSkipped: number;
  /** Total files that passed the include/exclude filters. */
  filesEligible: number;
}

export interface SearchMatch {
  /** Workspace-relative path, POSIX separators. */
  path: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column of match start. */
  col: number;
  /** Full content of the matching line. */
  preview: string;
  /** Up to 1 line before the match. */
  before: string[];
  /** Up to 1 line after the match. */
  after: string[];
}

/* ============================================================
   Chat sessions (SQLite-backed multi-session persistence)    */
/* ============================================================ */

/**
 * Hub-mode project — a named container grouping chat sessions under a
 * shared workspaceRoot. Persisted to userData/projects.json by the main
 * process. workspaceRoot can be null for "inbox-style" projects with no
 * associated filesystem folder.
 */
export interface Project {
  id: string;
  name: string;
  /** Absolute path to the workspace folder, or null if folder-less. */
  workspaceRoot: string | null;
  /** sha1(workspaceRoot) — matches ChatSession.workspaceId so the sidebar can
   *  group chats under the project without rehashing in the renderer. */
  workspaceId: string | null;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
}

/* ============================================================ */

export interface ChatSession {
  id: string;
  workspaceId: string;
  title: string;
  created: number;
  updated: number;
  provider?: string;
  model?: string;
  mode?: string;
  messageCount: number;
  /** Archived chats are hidden from the active sidebar lists but kept in
   *  the database — surfaced only in the "Archived" section. */
  archived: boolean;
}

/**
 * One row of a FTS5 chat-search result. `snippet` already contains <mark>
 * delimiters around the matched terms (16-token context window).
 */
export interface ChatSearchHit {
  chatId: string;
  snippet: string;
}

/**
 * One tool call inside a persisted assistant turn. The `input` is the
 * model's tool arguments (as stored in the tool_use block); `result` and
 * `isError` are back-filled from the tool_result frame that follows in
 * the conversation. `result` is absent only when the call was never
 * resolved (e.g. the session was interrupted mid-execution).
 */
export interface HistoryToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: string;
  isError?: boolean;
  /** Rich replay payload (screenshot, diagnostics, search hits) persisted in
   *  ui_meta — restores the structured card views instead of text parsing. */
  display?: ToolDisplay;
}

/**
 * Ordered render block for a replayed assistant turn — a text run or a
 * coalesced group of consecutive tool calls, in the exact order they were
 * streamed and stored. Mirrors the renderer's live `TurnBlock` so a reloaded
 * session interleaves "model speaks → acts → speaks" identically to live,
 * rather than hoisting every tool above or below the answer text.
 */
export type HistoryTurnBlock =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; ids: string[] }
  /** Reasoning in the position it was produced. Timing is live-only, so a
   *  replayed block carries text alone. */
  | { kind: 'thinking'; text: string };

/**
 * Replay payload for switching to a persisted chat. The main process
 * walks the stored Message[] for the chat and projects it into a flat
 * sequence of UI turns — user text, assistant text/thinking, and the
 * tool calls (with their results) so the restored transcript matches
 * what was on screen live, not a text-only summary.
 */
export interface HistoryTurn {
  kind: 'user' | 'assistant';
  text: string;
  thinking?: string;
  /** Tool calls issued in this assistant turn, in order. Absent on user
   *  turns and on assistant turns that called no tools. */
  toolCalls?: HistoryToolCall[];
  /** Exact interleaved render order (text runs ↔ tool groups). Absent on
   *  user turns and on legacy rows persisted before ordering was tracked —
   *  the renderer falls back to an approximate tools-then-text body then. */
  body?: HistoryTurnBlock[];
  /** Images the reader attached to a user turn. Persisted with the message,
   *  so reopening the chat shows the picture rather than a sentence that
   *  refers to one nobody can see. */
  images?: Array<{ mediaType: string; base64: string }>;
}

/** One welcome-screen suggested task chip (churn/git-status derived). */
export interface SuggestedTask {
  label: string;
  prompt: string;
}

/* ============================================================
   Model council — parallel second opinions                    */
/* ============================================================ */

/**
 * One agent write that the transcripts recorded against a file.
 *
 * There is no line number here and there used to be one, always `1`, because
 * nothing in a transcript says which lines a write landed on. A gutter built
 * on that decorated every file at line 1 and called it authorship.
 */
export interface AIWrite {
  chatId: string;
  chatTitle: string;
  /** The tool as the transcript recorded it — retired names included. */
  tool: string;
  /** Epoch ms of the assistant message that carried the call. */
  ts: number;
  /** The conversation's model. NOT the model at that turn — none is stored. */
  model: string | null;
}

/** What the transcripts know about who wrote a file. */
export interface FileAuthorship {
  /** The workspace-relative path the answer is about. */
  path: string;
  /**
   * Whether the transcripts could be searched at all. False when there is no
   * workspace or no persistence — which is a different answer from "the agent
   * never wrote this file", and the caller must not print the second when it
   * means the first.
   */
  answered: boolean;
  /** Newest first. */
  writes: AIWrite[];
}

/* ============================================================
   LSP (tsserver) shared shapes                               */
/* ============================================================ */

/** A position in a file returned by an LSP query. */
export interface LspLocation {
  /** Absolute path to the file. */
  path: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  col: number;
}

/** Definition result — one hit per overload / declaration site. */
export interface LspDefinition extends LspLocation {}

/** Reference result — one hit per usage site. */
export interface LspReference extends LspLocation {}

/** Hover tooltip produced by quickInfo. */
export interface LspHover {
  /** Formatted type / signature string shown in the hover widget. */
  displayString: string;
  /** Optional JSDoc text. */
  documentation?: string;
}

/** A single edit site produced by a rename operation. */
export interface LspRenameLocation extends LspLocation {
  /** Length of the identifier to replace at (line, col). */
  length: number;
}

/** A workspace symbol search result (navto). */
export interface LspWorkspaceSymbol {
  name: string;
  /** tsserver kind string, e.g. "function", "class", "interface". */
  kind: string;
  /** Absolute path to the file containing the symbol. */
  path: string;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  col: number;
}

/** A node in the tsserver navtree response. */
export interface LspNavTreeNode {
  text: string;
  kind: string;
  kindModifiers: string;
  /** 1-based start line of the node's span. */
  startLine: number;
  /** 1-based start column of the node's span. */
  startCol: number;
  /** 1-based end line of the node's span. */
  endLine: number;
  children?: LspNavTreeNode[];
}

/** Emitted by main when a file opens whose language server is not installed. */
export interface LspMissingServerHint {
  /** Human-readable name, e.g. "Python" or "Rust". */
  languageName: string;
  /** The file extension that triggered the hint, e.g. ".py". */
  extension: string;
  /** Suggested install command to show in the banner. */
  installHint: string;
}

/* ============================================================
   Composer — multi-file structured agent edits (Phase 19)   */
/* ============================================================ */

export interface ComposerFileChange {
  /** Workspace-relative or absolute path. */
  path: string;
  action: 'create' | 'modify' | 'delete' | 'rename';
  /** Destination path when action is "rename". */
  newPath?: string;
  /** Proposed full file content (for create/modify). */
  proposed: string;
}

export interface ComposerStep {
  /** 1-based step number. */
  step: number;
  /** Short step title. */
  title: string;
  /** Markdown description of this step. */
  description: string;
  files: ComposerFileChange[];
}

export interface ComposerPlan {
  title: string;
  /** 2-3 sentence description of what the plan accomplishes. */
  summary: string;
  steps: ComposerStep[];
}

export interface ComposerDecision {
  kind: 'apply' | 'apply-selected' | 'reject';
  /** Populated when kind === 'apply-selected'. */
  acceptedFilePaths?: string[];
  /** Optional user-edited plan (steerable spec — for future use). */
  editedPlan?: ComposerPlan;
}

/** IPC broadcast payload: main → renderer. */
export interface ComposerRequestPayload {
  id: string;
  plan: ComposerPlan;
}

/** IPC invoke payload: renderer → main. */
export interface ComposerResponsePayload {
  id: string;
  decision: ComposerDecision;
}

/* ============================================================
   Debate mode + Consensus prompting (Phase 21B)
   ============================================================ */

/* ============================================================
   Snapshot store — per-turn workspace state (Phase 22A)
   ============================================================ */

/** Serialisable snapshot summary safe to cross the IPC boundary. */
export interface SnapshotSummary {
  id: string;
  chatId: string;
  turnIndex: number;
  /** 'turn' = post-iteration capture (agent-history indexed, backs undo/redo);
   *  'checkpoint' = pre-message capture indexed by the timeline's user-turn
   *  position, which is what "rewind to this point" restores. */
  kind: 'turn' | 'checkpoint';
  ts: number;
  /** Number of files captured in the manifest. */
  fileCount: number;
  /** Total bytes of the files this snapshot holds. NOT the disk this
   *  capture added: blobs are content-addressed, so a second snapshot of
   *  an unchanged tree writes nothing and is still the same size. */
  size: number;
  /** The workspace root the manifest's relative paths were captured against —
   *  `null` on rows written before the column existed. Restoring it anywhere
   *  else writes one repository's files into another. */
  workspaceRoot: string | null;
}

/**
 * What a rewind did, and the four ways a path can end up untouched.
 *
 *  - `missing`  — the content-addressed blob is gone from our own store.
 *  - `skipped`  — the capture could not READ the file, so the snapshot never
 *                 held it; restore leaves it alone rather than deleting it.
 *  - `failed`   — the blob is here and the workspace refused the write.
 *  - `deleted`  — present now, absent from the snapshot, so removed.
 *
 * All four are separate facts with separate fixes, which is why they are
 * separate numbers.
 */
export interface RestoreOutcome {
  restored: number;
  deleted: number;
  missing: number;
  skipped: number;
  failed: number;
}

/** A single per-file change entry returned by snapshots:compare. */
export interface FileChangeSummary {
  path: string;
  change: 'added' | 'modified' | 'deleted' | 'renamed';
}

// ── MCP server management (Phase 14A) ────────────────────────────────────────

/* ============================================================
   Dependency graph — import-based codebase map (Phase 23A)
   ============================================================ */

export interface GraphNode {
  /** Workspace-relative path, POSIX separators. */
  id: string;
  /** File size in bytes (for visual weight). */
  size: number;
  language: string;
  /** Top-level export names, best-effort. */
  exports: string[];
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: 'static' | 'dynamic' | 'type-only';
}

export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  workspaceRoot: string;
  builtAt: number;
}

export interface MCPServerConfig {
  name: string;
  /** 'http' is Streamable HTTP — what hosted servers (GitHub's own) speak. */
  transport: 'stdio' | 'sse' | 'http';
  command?: string;
  args?: string[];
  /** stdio child environment. A value may be a `${secret:<key>}` placeholder,
   *  the same as `headers` — and this is the one that matters for a stdio
   *  server, since env is where its token goes. `args` and `url` are NOT
   *  expanded; a placeholder there reaches the server as its own literal
   *  text. */
  env?: Record<string, string>;
  url?: string;
  /** sse/http request headers. A value may be a `${secret:<key>}` placeholder,
   *  resolved in main at spawn — the config file never holds the credential. */
  headers?: Record<string, string>;
  /**
   * Which file this server lives in: `global` is the user's own config in
   * userData, `workspace` is the project's `.vellum/mcp.json`. Derived on
   * load, never written to either file. An account-level server (your GitHub)
   * belongs to you; a project-local one belongs to the repository.
   */
  scope?: 'global' | 'workspace';
  enabled: boolean;
}

/** One bridged MCP tool, as the connections panel lists it. The full meta
 *  (schemas, annotations) stays in main — a panel only needs the name, who
 *  serves it, and what it says it does. */
export interface McpToolSummary {
  serverName: string;
  toolName: string;
  description?: string;
  readOnlyHint?: boolean;
}

/* ============================================================
   Staged verification (Phase 24A)
   Runs typecheck / lint / tests sequentially before applying
   a diff. Streams stage-level progress via IPC broadcast.
   ============================================================ */

export type VerifyStage = 'typecheck' | 'lint' | 'tests' | 'custom';

export type VerifyStatus = 'idle' | 'running' | 'pass' | 'fail' | 'skipped' | 'error';

export interface VerifyResult {
  stage: VerifyStage;
  status: VerifyStatus;
  output?: string;
  durationMs?: number;
  errorCount?: number;
}

/** Outcome of a checkpoint rewind (files + transcript back to one turn). */
export interface CheckpointRewindResult {
  ok: boolean;
  /** Files rewritten from the snapshot. */
  restored: number;
  /** Files deleted because they did not exist at that turn. */
  deleted: number;
  /** True when the transcript was cut back to the turn as well. */
  truncated: boolean;
  /** Present when nothing could be done — no snapshot for that turn, etc. */
  reason?: 'no-snapshot' | 'no-chat' | 'busy' | 'error';
}

/* ── Self-review — the agent's read of its own diff ───────────────── */

export interface VerifyStageConfig {
  stage: VerifyStage;
  enabled: boolean;
  /** Override default command for this stage. */
  command?: string;
}

export interface VerifyConfig {
  enabled: boolean;
  stages: VerifyStageConfig[];
  /** When true, the Apply button in DiffPreviewOverlay is disabled if any stage fails. */
  blockOnFail: boolean;
  /** Stages the agent runs automatically at the end of a turn that wrote
   *  files, to catch its own regressions and fix them before finishing.
   *  Defaults to ['typecheck'] — a fast gate that won't eat the loop's wall
   *  clock. Adding 'tests' turns this into a real fix loop (the agent re-runs
   *  and repairs failures) at the cost of slower turns, so it is opt-in. */
  autoStages?: VerifyStage[];
}

export interface MCPServerStatus {
  name: string;
  state: 'disconnected' | 'connecting' | 'connected' | 'error';
  toolCount: number;
  lastError?: string;
}

/* ============================================================
   Build Watcher (Phase 24B-C)
   Error events broadcast when the build-watcher parses output
   from a monitored dev-server or test-runner session.
   ============================================================ */

export interface WatcherErrorEvent {
  source: 'typescript' | 'eslint' | 'generic';
  message: string;
  /** e.g. "src/foo.ts:10:5" — undefined when location cannot be parsed. */
  location?: string;
  sessionId: string;
}

/* ============================================================
   GitHub Pull Requests (Phase 26B)
   ============================================================ */

export type GhPRState = 'open' | 'draft' | 'closed' | 'merged';
export type GhCheckState = 'success' | 'failure' | 'pending' | 'neutral' | 'unknown';

/**
 * gh's own categorisation of a check's state — its word, not ours.
 *
 * `gh pr checks --json` carries a `bucket` field precisely so a caller does
 * not have to map twenty state strings itself. `unknown` is only reached on a
 * gh too old to send it.
 */
export type GhCheckBucket = 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel' | 'unknown';

/** One CI check on a pull request. */
export interface GhCheckRun {
  name: string;
  bucket: GhCheckBucket;
  /** The raw state, e.g. SUCCESS, FAILURE, IN_PROGRESS. */
  state: string;
  workflow: string;
  /** Web URL for the run, when gh gives one. */
  link: string;
  description: string;
  /** ISO-8601, or empty when the check has not started or finished. */
  startedAt: string;
  completedAt: string;
}
export type GhReviewState = 'approved' | 'changes_requested' | 'commented' | 'pending' | 'none';

export interface GhPRCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  authoredAt: string;
}

export interface GhPRFile {
  path: string;
  additions: number;
  deletions: number;
  patch?: string;
}

export interface GhPRReviewComment {
  id: number;
  author: string;
  body: string;
  path?: string;
  line?: number;
  createdAt: string;
}

export interface GhPR {
  number: number;
  title: string;
  state: GhPRState;
  author: string;
  /** ISO-8601 */
  createdAt: string;
  updatedAt: string;
  /** Web URL for "open in browser". */
  url: string;
  /** Body markdown. */
  body?: string;
  checksState: GhCheckState;
  reviewState: GhReviewState;
  isDraft: boolean;
  headRef: string;
  baseRef: string;
  commits?: GhPRCommit[];
  files?: GhPRFile[];
  reviewComments?: GhPRReviewComment[];
}

/* ============================================================
   Recipes — multi-step agent workflows (Phase 27A)
   ============================================================ */

export interface RecipeStep {
  instruction: string;
  allowedTools?: string[];
  pauseAfter?: boolean;
}

export interface RecipeArgument {
  name: string;
  description: string;
  default?: string;
}

export interface Recipe {
  id: string;
  name: string;
  description: string;
  source: 'user' | 'workspace';
  arguments: RecipeArgument[];
  steps: RecipeStep[];
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

/* ============================================================
   Codemod — regex-based workspace codemods (Phase 27B)
   ============================================================ */

/* ============================================================
   Workspace settings — .vellum/settings.json per-workspace overrides
   ============================================================ */

/* ============================================================
   Auto-updater (electron-updater bridge)
   Renderer-safe subset types — no electron-updater import needed.
   ============================================================ */

export interface UpdateInfo {
  version: string;
  releaseDate?: string;
  releaseName?: string;
  releaseNotes?: string;
}

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; info: UpdateInfo }
  | { status: 'not-available' }
  /** The probe never ran: the privacy setting, or an org policy, blocks
   *  it. Distinct from 'not-available', which is the feed's answer — one
   *  is a check that came back empty, the other a check nobody made. */
  | { status: 'blocked' }
  | { status: 'downloading'; progress: UpdateProgress }
  | { status: 'downloaded'; info: UpdateInfo }
  | { status: 'error'; message: string };

/**
 * Release-notes payload for the post-update changelog screen.
 *
 * `notes` is the markdown body of the section matching the running version.
 * `shouldShow` is true only when the app has been seen before at a different
 * version (i.e. a real update happened) — never on first install.
 */
/* ============================================================
   Deep links — vellum:// custom protocol                    */
/* ============================================================ */

export type DeepLink =
  | { kind: 'workspace.open'; path: string }
  | { kind: 'chat.share'; id: string }
  | { kind: 'license.activate'; token: string }
  | { kind: 'unknown'; raw: string };

/* ============================================================
   Crash reporting                                             */
/* ============================================================ */

export interface CrashReport {
  id: string;
  ts: number;
  source: 'main' | 'renderer';
  type: 'uncaught' | 'rejection' | 'react' | 'gpu-process';
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
}

/* ============================================================
   Plugin host (Phase 29A)
   Local plugin system — folder-based extensions that contribute
   skills, tools, commands, and themes to Vellum.
   ============================================================ */

export interface PluginManifest {
  id: string;                   // unique, matches folder name; lowercase + dashes
  name: string;                 // display name
  version: string;              // semver
  description: string;
  author?: string;
  homepage?: string;
  /** Vellum host API version this plugin targets. Currently '1'. */
  api: '1';
  /** What this plugin contributes. */
  contributes?: {
    skills?: boolean;        // load *.md from skills/
    tools?: string;          // path to tools.json
    commands?: string;       // path to commands.json
    themes?: string[];       // theme css file paths
  };
  /** Permissions the plugin asks for. */
  permissions?: PluginPermission[];
}

export type PluginPermission =
  | { kind: 'fs.read'; paths: string[] }
  | { kind: 'fs.write'; paths: string[] }
  | { kind: 'net.fetch'; hosts: string[] }
  | { kind: 'shell.exec'; commands: string[] };

/**
 * One declarative slash command contributed by a plugin. Loaded from
 * `contributes.commands` (a path to a JSON file relative to the plugin
 * root). The `body` field is a markdown template that the renderer's
 * slash handler drops into the chat input when the user types `/id`.
 *
 * v1 is purely declarative — no JS execution. Future SDK versions can
 * add a `script` field that runs in a sandboxed worker.
 */
export interface PluginCommandDef {
  /** Slash command id WITHOUT the leading slash, e.g. "translate". */
  id: string;
  /** Human label shown in the dropdown, defaults to "/<id>". */
  label?: string;
  description: string;
  /** Markdown body inserted into the chat input on invocation. May
   *  reference `$ARGS` to substitute everything the user typed after
   *  the command name. */
  body: string;
}

/** A plugin command def annotated with its source plugin id, for IPC. */
export interface PluginCommandContribution extends PluginCommandDef {
  pluginId: string;
}

/**
 * One declarative agent tool contributed by a plugin. Two execution
 * backends are supported (mutually exclusive — must specify exactly
 * one):
 *
 *  - `command` (v1.5): shell template with `{{varname}}` substitution.
 *    Conservative character set ([A-Za-z0-9._:/-]) on user-controlled
 *    inputs; runs via the workspace terminal.
 *  - `script` (v2.0): path (relative to the plugin root) to an ES
 *    module exporting `execute(input)`. Runs in a Node `worker_threads`
 *    Worker with memory cap (64 MB old / 16 MB young) and the tool's
 *    timeoutMs enforcing termination.
 *
 * The script path goes through the same SAFE_VALUE check as command
 * tokens; user-controlled input flows through structured-clone to the
 * worker, so it isn't shell-substituted at all (no injection surface).
 *
 * No JS execution beyond the user's own script — the worker has access
 * to Node built-ins but no Vellum host API. Future v2.x may expose a
 * limited host-API channel via parentPort messaging.
 */
export interface PluginToolDef {
  /** Tool name shown to the model. Lowercase + underscores, e.g. "rust_clippy_check". */
  id: string;
  description: string;
  /** JSON Schema object for input validation. Optional — defaults to no-args. */
  input_schema?: Record<string, unknown>;
  /** Shell command template. Mutually exclusive with `script`. */
  command?: string;
  /** ES-module path relative to the plugin root. Mutually exclusive with `command`. */
  script?: string;
  /** Default capability is 'execute'. */
  capability?: 'read' | 'execute';
  /** Optional override timeout (default 5 minutes, hard cap 30 min). */
  timeoutMs?: number;
}

/** Plugin tool def annotated with its source plugin id + absolute root
 *  dir, for IPC + registry. The rootDir lets the tool builder substitute
 *  the reserved `{{plugin_root}}` template variable so plugins can ship
 *  their own scripts and invoke them via the declarative command path
 *  (e.g. `node {{plugin_root}}/main.mjs {{query}}`). */
export interface PluginToolContribution extends PluginToolDef {
  pluginId: string;
  rootDir: string;
}

export interface InstalledPlugin {
  manifest: PluginManifest;
  /** Absolute folder path. */
  rootDir: string;
  enabled: boolean;
  loadError?: string;
}

/* ============================================================
   Plugin marketplace (Phase 29B — browse / install from registry)
   Types defined here so the preload bridge compiles; Worker B
   implements the remote registry calls.
   ============================================================ */

export interface MarketplaceListing {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  homepage?: string;
  /** Semver range of the Vellum host API this listing targets. */
  api: string;
  /** Download URL for the plugin tarball (.tar.gz). */
  tarball: string;
  /** SHA-256 hex digest of the tarball for integrity verification. */
  sha256: string;
  /** Publisher id whose pinned ed25519 key signs this tarball. A claimed
   *  publisher whose key is not in the local trust store blocks the install
   *  (fail-closed — a signed listing must never silently downgrade). */
  publisher?: string;
  /** Base64 ed25519 signature over the raw tarball bytes. */
  signature?: string;
  /** Total install count — informational. */
  installs?: number;
  /** Star rating 0–5 — informational. */
  rating?: number;
  /** Tags for filtering (e.g. "productivity", "theme"). */
  tags?: string[];
  /** UI-only capability badges (e.g. "fs.read", "shell.exec"). */
  capabilities?: string[];
  /** When true, this listing surfaces at the top of the marketplace. */
  featured?: boolean;
  /** ISO 8601 date string of last update — informational. */
  updatedAt?: string;
}

export interface MarketplaceRegistry {
  schemaVersion: string;
  listings: MarketplaceListing[];
}

export interface WorkspaceSettings {
  defaultModel?: string;
  /** Workspace-scoped default provider. Overrides the global last-used provider
   *  when this workspace is active. Set via Settings → Workspace tab. */
  defaultProvider?: ProviderId;
  /** Workspace-scoped default mode id. */
  defaultMode?: ModeId;
  /** Skip the AUTOMATIC index for this workspace — the boot pass and the
   *  one after a workspace change. A reindex the user asks for still runs,
   *  the same call the read budget makes about an explicit range. Read by
   *  `startAutoIndex`; the cost it stops is in `runFullReindex`'s own
   *  comment, a paid embedder taking the whole repository each launch. */
  disableIndexing?: boolean;
  /** Custom env vars exposed to terminal/tools. */
  env?: Record<string, string>;
}

/* ============================================================
   LLM audit log — append-only trust record                    */
/* ============================================================ */

/** One bucket in a daily token-usage time series. `date` is ISO date
 *  YYYY-MM-DD in UTC; counts are sums across every recorded request
 *  whose `ts` fell inside that UTC day. */
export interface SpendDayPoint {
  date: string;
  input: number;
  output: number;
  total: number;
  usd?: number;
}

export interface AuditLLMRequest {
  id: string;
  ts: number;
  provider: string;
  model: string;
  chatId?: string;
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Tokens of the prompt the provider served from ITS cache.
   *
   * Undefined means the provider did not report caching at all — which is a
   * different fact from a zero-token hit, and the one that matters: roughly
   * half of every agent turn is the same system prompt and tool definitions,
   * about 6,600 of a 13,600-token median. That prefix was deliberately made
   * byte-stable so a provider could cache it, and nothing has ever measured
   * whether one does. A field that collapsed "no hit" and "no answer" into 0
   * would have kept it that way.
   */
  cacheReadTokens?: number;
  /**
   * Of `inputTokens`, how many were WRITTEN to cache this turn.
   *
   * Anthropic only, and the half that explains a bill: a write is billed at
   * 1.25x the input rate where a read is 0.1x, so a session that rebuilds
   * its cacheable prefix costs twelve times one that reuses it. The adapter
   * has reported it since caching was added and nothing read it, which is
   * why `promptCacheRate` could say a session was 95% cached while the
   * remaining 5% was being re-written every turn.
   */
  cacheWriteTokens?: number;
  redactionCount: number;
  /**
   * Hash of the USER message this request carried. Named `promptSha256`
   * until 2026-09-18, which read as the prompt and is not: the prompt is
   * mostly the system half, and that is the next field.
   */
  userMessageSha256: string; // hex
  /**
   * Hash of the CACHEABLE half — the system prompt as it was built for
   * this request.
   *
   * About half of a median turn is that prefix (~6,600 of 13,600 tokens),
   * and it is byte-stable on purpose so a provider can cache it.
   * `prefix-stability.test.ts` holds the SHAPE of that — no per-turn signal
   * may be built into the system prompt — but nothing recorded whether it
   * actually stayed identical in a live session, which is a different
   * question with different answers: a CLAUDE.md the watcher re-read, a
   * skills list that reordered, a taste.md that changed all move it, and
   * the only symptom is a bill.
   *
   * With this, "how many distinct prefixes did this chat send" is a query.
   * Absent on records written before it existed.
   */
  systemSha256?: string; // hex
  durationMs?: number;
  /** Milliseconds from request to the first text token. The one latency the
   *  user feels directly, and until this field the log could not tell a slow
   *  model from a slow first byte. Absent on a turn with no text. */
  ttftMs?: number;
  status: 'success' | 'error' | 'blocked';
  errorKind?: string; // e.g. 'rate-limit', 'local-only', 'auth'
  /**
   * What the provider actually said, normalised — first line, paths and
   * numbers and quoted values replaced, credentials removed first.
   *
   * `errorKind` is classified from the HTTP status alone, so an error without
   * one lands in `unknown`: 40 of the 80 failures in this machine's audit log,
   * half of them saying only that something went wrong. A shape groups, so
   * forty sockets resetting read as one fact, and it stays metadata — the log
   * has never held content and does not start here.
   */
  errorShape?: string;
}

/* ============================================================
   Privacy — local-only egress gate + secret redaction         */
/* ============================================================ */

export interface PrivacySettings {
  localOnly: boolean;
  redactSecrets: boolean;
  redactPii: boolean;
  redactFilePaths: boolean;
  /** Stop the updater asking the feed for a newer version. OFF by default:
   *  the check is how fixes reach an install, and it sends nothing but the
   *  request itself. */
  blockUpdateChecks: boolean;
  allowedHosts: string[];
}

/**
 * The answer to a side question (`/btw`) — shown above the composer and never
 * written into the conversation. `reason` is a sentence for the person, not a
 * code: it is what the dock prints.
 */
export type SideAnswer =
  | { ok: true; answer: string; provider: string; model: string }
  | { ok: false; reason: string };

export interface RedactionMatch {
  start: number;
  end: number;
  kind: 'api-key' | 'env' | 'email' | 'phone' | 'path' | 'token' | 'aws' | 'private-key';
  replacement: string;
}

export interface RedactionResult {
  text: string;
  matches: RedactionMatch[];
}

/* ============================================================
   Permission modes (Claude Code-style)
   Controls how aggressively the agent auto-approves tool calls.
   ============================================================ */

/** Four-mode permission gate for agent tool execution. */
export type PermissionMode = 'ask' | 'accept-edits' | 'bypass-permissions' | 'plan';

/**
 * The outcome of a permission check for a given tool capability.
 * - allow  → proceed without user prompt
 * - ask    → surface to the user for explicit approval
 * - deny   → block immediately, do not execute
 */
export interface ToolPermissionDecision {
  outcome: 'allow' | 'ask' | 'deny';
  reason?: string;
  /**
   * What drove the decision: the active mode, a specific rule, the default
   * fallback, or a `seatbelt` — the danger and egress gates, whose `ask`
   * holds even in bypass-permissions mode.
   */
  source: 'mode' | 'rule' | 'fallback' | 'seatbelt';
}

/**
 * Tool capability classification used by the permission engine.
 * Every tool in the registry carries one of these tags.
 */
export type ToolCapabilityClass = 'read' | 'edit' | 'execute' | 'network' | 'destructive';

/* ============================================================
   Permission rules — allow/deny overrides for tool invocations
   ============================================================ */

export interface PermissionRule {
  /** e.g. 'Bash(git:*)', 'Read(./src/**)', 'WebFetch(api.openai.com/*)' */
  pattern: string;
  effect: 'allow' | 'deny';
  source: 'global' | 'workspace';
}

export interface PermissionRuleTierHealth {
  /** Why this tier's file could not be read, or null when it was — which
   *  includes the ordinary case of there being no file at all. */
  failure: string | null;
  /** Entries in the file that were not usable rules. The file was read;
   *  these were dropped, and the rest of it still applies. */
  skipped: number;
}

export interface PermissionRulesHealth {
  global: PermissionRuleTierHealth;
  workspace: PermissionRuleTierHealth;
}

export interface PermissionRuleSet {
  global: PermissionRule[];
  workspace: PermissionRule[];
  /**
   * Whether each tier was actually read. A DENY rule is a protection, and
   * a malformed file used to drop every one of them and look exactly like
   * a machine with no rules configured.
   */
  health: PermissionRulesHealth;
}

/* ============================================================
   Tool-approval IPC (non-edit tools in 'ask' permission mode)
   ============================================================ */

/**
 * Payload broadcast from main → renderer when a non-edit tool call requires
 * explicit user approval (permission mode 'ask' or 'accept-edits').
 */
export interface ToolApprovalRequest {
  id: string;
  /** Canonical tool identifier: 'Bash', 'WebFetch', 'mcp.foo.bar', etc. */
  toolName: string;
  /** One-line human-readable preview shown prominently in the overlay. */
  summary: string;
  /** Optional multi-line context (full command, URL, JSON input, etc.). */
  details?: string;
  /** Whether the tool declares itself destructive — surfaces a red indicator. */
  destructive: boolean;
  /** Capability class for colouring / iconography. */
  capability: 'read' | 'edit' | 'write' | 'shell' | 'network' | 'interact' | 'mcp-all';
  /** Why the harness is asking, when a seatbelt asked rather than the mode. */
  reason?: string;
  /** A seatbelt asked: the queue must not auto-allow it in bypass mode. */
  seatbelt?: boolean;
}

/**
 * Response sent from renderer → main via IPC.ToolApproval.Response to
 * settle the pending Promise inside ToolApprovalQueue.
 */
export interface ToolApprovalDecision {
  id: string;
  decision: 'allow' | 'deny';
  /**
   * When true the front-end also wants to persist an exact-match allow rule
   * so this tool+arg combo is automatically approved in future sessions.
   */
  remember?: boolean;
}

/* ============================================================
   Org policy — enterprise fleet management (Phase 30A)
   Delivered via vellum-org-policy.json by MDM or admin.
   ============================================================ */

export interface OrgPolicy {
  schemaVersion: '1';
  /** Org name shown in Settings → Org Policy. */
  orgName?: string;
  /** Contact for help (email or URL) shown when a setting is locked. */
  contact?: string;
  /** Allowed providers; empty array = all allowed. */
  allowedProviders?: string[];
  /** Allowed model ids; empty array = all allowed. */
  allowedModels?: string[];
  /** Force a permission mode and prevent the user from changing it. */
  forcePermissionMode?: 'ask' | 'accept-edits' | 'bypass-permissions' | 'plan';
  /** Force local-only network mode. */
  forceLocalOnly?: boolean;
  /** Force secret redaction on. */
  forceRedactSecrets?: boolean;
  /** Disable specific tool ids. */
  disabledTools?: string[];
  /** Disable specific MCP server names. */
  disabledMcpServers?: string[];
  /** Disable plugin install (lock the marketplace). */
  disablePluginInstall?: boolean;
  /** Disable telemetry/auto-update. */
  disableTelemetry?: boolean;
  /** Allow user-level policy file to override system file? */
  allowUserOverride?: boolean;
}

export interface ResolvedOrgPolicy {
  policy: OrgPolicy | null;
  source: 'system' | 'user' | 'none';
  /** Each lock describes a specific UI control to disable + a reason text. */
  locks: OrgPolicyLock[];
}

export interface OrgPolicyLock {
  field: string;       // e.g. 'permissionMode', 'localOnly', 'provider:openai'
  reason: string;      // human-readable
  contact?: string;
}

/* ============================================================
   Spend limits — daily/monthly token budget caps               */
/* ============================================================ */

export interface SpendLimits {
  dailyTokens: number | null;     // null = no limit
  monthlyTokens: number | null;
  /** Pre-warning thresholds (0..1). When usage exceeds threshold, banner appears. */
  warnThreshold: number;
  /** USD price-per-token estimates per model — display only. */
  priceTable?: Record<string, { input: number; output: number }>; // $ per 1M tokens
}

export interface SpendUsage {
  today: { input: number; output: number; total: number };
  month: { input: number; output: number; total: number };
  /** Estimated USD spend for the PRICED part of the window (uses priceTable). */
  todayUsd?: number;
  monthUsd?: number;
  /** Tokens in the month window whose model is absent from the price table.
   *  The USD figures above exclude them, so a surface showing a total has to
   *  show this too or it is presenting a partial sum as the bill. */
  unpricedTokens?: number;
  /** Which models those were, so the fix is one edit away. */
  unpricedModels?: string[];
}

export interface SpendStatus {
  limits: SpendLimits;
  usage: SpendUsage;
  blocked: boolean;
  blockedReason?: 'daily' | 'monthly';
  warnings: { period: 'daily' | 'monthly'; pct: number }[];
}

export type SpendWindow = 'today' | 'month';

export interface SpendModelRow {
  model: string;
  provider: string;
  input: number;
  output: number;
  total: number;
  usd?: number;
}

export interface SpendChatRow {
  chatId: string;
  chatTitle: string;
  tokens: number;
  usd?: number;
}

export interface SpendToolRow {
  toolName: string;
  calls: number;
}

export interface SpendBreakdown {
  window: SpendWindow;
  byModel: SpendModelRow[];
  byChat: SpendChatRow[];
  byTool: SpendToolRow[];
}

/* ============================================================
   Security agents — curated static scan agent definitions      */
/* ============================================================ */

/* ============================================================
   Process-wide app settings — read at boot before whenReady,
   so the toggle requires an app restart to take effect.
   ============================================================ */

/* ============================================================
   VSIX Extension loader (limited — themes / grammars / snippets only)
   No extension host, no activation events, no commands.
   ============================================================ */

/** Contribution types that are safe to load without an extension host. */
export type VsixContributionKind =
  | 'themes'
  | 'grammars'
  | 'snippets'
  | 'commands'
  | 'languages'
  | 'debuggers'
  | 'activation';

/** VSCode/VSIX package.json shape (relevant fields only). */
export interface VsixManifest {
  /** Globally unique id, e.g. "dracula-theme.theme-dracula". */
  id: string;
  name: string;
  displayName?: string;
  version: string;
  description?: string;
  publisher: string;
  /** Author block from package.json. */
  author?: string | { name: string };
  homepage?: string;
  /** Extension contributions. */
  contributes?: {
    themes?: VsixThemeContribution[];
    grammars?: VsixGrammarContribution[];
    snippets?: VsixSnippetContribution[];
    commands?: Array<{ command: string; title: string; category?: string; icon?: unknown }>;
    languages?: unknown[];
    debuggers?: unknown[];
    configuration?: unknown;
    keybindings?: unknown[];
    [key: string]: unknown;
  };
  /** Code-running extension entry point (CommonJS module, relative to root). */
  main?: string;
  /** Browser/web entry point (unused — desktop host only). */
  browser?: string;
  activationEvents?: string[];
  extensionDependencies?: string[];
  extensionPack?: string[];
  engines?: { vscode?: string; node?: string };
}

export interface VsixThemeContribution {
  label: string;
  uiTheme: 'vs' | 'vs-dark' | 'hc-black';
  path: string;
}

export interface VsixGrammarContribution {
  language?: string;
  scopeName: string;
  path: string;
}

export interface VsixSnippetContribution {
  language: string;
  path: string;
}

/** A fully installed VSIX extension on disk. */
export interface InstalledExtension {
  manifest: VsixManifest;
  /** Absolute folder path under userData/extensions/<publisher>.<name>/. */
  rootDir: string;
  enabled: boolean;
  /** Which contribution kinds were actually found and registered. */
  kinds: VsixContributionKind[];
  loadError?: string;
}

/** Slimmed-down Open VSX registry search result. */
export interface OpenVsxResult {
  /** e.g. "dracula-theme.theme-dracula" */
  extensionId: string;
  displayName: string;
  version: string;
  description?: string;
  publisher: string;
  /** Download URL for the .vsix file. */
  downloadUrl: string;
  /** Icon URL (may be undefined for many extensions). */
  iconUrl?: string;
  /** Which registry the result came from. */
  source?: 'open-vsx' | 'vs-marketplace';
  /** Install count (popularity), when the registry reports it. */
  installs?: number;
}

export interface ExtensionInstallResult {
  ok: boolean;
  manifest?: VsixManifest;
  error?: string;
}

/** Result of bulk-importing data-only extensions from a local VS Code install. */
export interface ExtensionImportSummary {
  /** Ids (publisher.name) successfully imported. */
  imported: string[];
  /** Count of extensions skipped — host-requiring or contributing nothing usable. */
  skipped: number;
  /** Non-fatal errors hit while reading/copying individual extensions. */
  errors: string[];
}

/** Monaco token rule — used in PreparedTheme data. */
export interface MonacoTokenRule {
  token: string;
  foreground?: string;
  fontStyle?: string;
}

/** Monaco theme data — passed to monaco.editor.defineTheme() in the renderer. */
export interface MonacoThemeData {
  base: 'vs' | 'vs-dark' | 'hc-black';
  inherit: boolean;
  rules: MonacoTokenRule[];
  colors: Record<string, string>;
}

/** A theme ready to pass to monaco.editor.defineTheme(). */
export interface PreparedTheme {
  /** Stable id passed to monaco.editor.setTheme(). */
  id: string;
  label: string;
  data: MonacoThemeData;
}

// ── Best-of-N ────────────────────────────────────────────────────────────────

/** A remote `vellum serve` endpoint reachable from this machine (typically
 *  127.0.0.1:<port> through an SSH tunnel — the API server itself binds
 *  loopback-only by design). The bearer token lives in the SecretStore. */
/** Where a watched remote turn got to. See `ipc/remote-events.ts`. */
export interface RemoteOutcome {
  /** The prose the remote model produced. */
  text: string;
  /** Tool names in the order they first ran. */
  tools: string[];
  /** The failure that ended the turn, when one did. */
  error: string | null;
  /** Whether the turn ended, as opposed to the watch timing out. */
  done: boolean;
  /** Ended because someone stopped it. Not a failure, and not still
   *  running — the two things `done` alone cannot tell apart. */
  aborted: boolean;
  /** Events seen — zero separates a silent turn from a dead connection. */
  events: number;
}

export interface RemoteRunner {
  name: string;
  url: string;
}

/** A task sent to a runner's fleet (`POST /v1/tasks`), always run in a
 *  worktree on that machine. `design` is not offered: its tools need the
 *  desktop's browser, which a `vellum serve` host does not have. */
export interface RemoteTaskRequest {
  prompt: string;
  mode?: Exclude<ModeId, 'design'>;
  /** `done:` commands, run in the task's worktree when it ends. */
  acceptance?: string[];
  model?: string;
  /** A finished task on the same runner to continue in its worktree and
   *  branch — how review notes go back to the code they are about. */
  followUp?: string;
  /** One of N attempts at the same brief on that runner (`/attempts --on`). */
  attemptGroup?: string;
}

/** What a runner answered before it was saved (ipc/remote-client.ts `probeRunner`). */
export interface RunnerProbe {
  version: string;
  /** The token it was given: a read-only one can watch and never send work. */
  scope: 'full' | 'read';
  /** Whether it runs worktree tasks (`/v1/tasks`), or is an older or agentless server. */
  fleet: boolean;
  root: string | null;
  origin: string | null;
  /** Same repository as this project's `origin`; null when either has none. */
  sameRepository: boolean | null;
}

/** One runner's fleet as the desktop shows it. `failure` is why it could not
 *  be asked, which is a different answer from an empty list. */
export interface RemoteFleet {
  runner: string;
  /** The folder the runner serves, so a task is never read as this one's. */
  root: string | null;
  tasks: BackgroundTaskSummary[];
  failure: string | null;
}

export interface AppSettings {
  /** Hardware (GPU) acceleration. Default true. Toggle requires restart. */
  hardwareAcceleration: boolean;
  /** Remote runners — named `vellum serve` endpoints for /remote dispatch. */
  remoteRunners?: RemoteRunner[];
  /** Auto-download updates in the background. Default true. Read by the
   *  updater before each check; toggling takes effect on the next check. */
  autoUpdate: boolean;
  /** Last active provider — restored on boot so the user's chosen provider
   *  survives app restarts. Null means "use the default (anthropic)". */
  lastProvider: ProviderId | null;
  /** Last active model id paired with lastProvider. */
  lastModel: string | null;
  /** Last opened workspace folder. Auto-restored on boot when present
   *  (and the path still exists). */
  lastWorkspace: string | null;
  /** Last active chat session id. Auto-resumed on boot so the user lands
   *  in the conversation they were last using rather than a blank slate. */
  lastActiveChatId?: string | null;
  /** When true, the local HTTP API server boots on app ready. Bound to
   *  127.0.0.1 only — never exposed to other hosts. Default false. */
  apiServerEnabled?: boolean;
  /** Port the local HTTP API server binds to. Default 3839. */
  apiServerPort?: number;
  /** Opt in to Anthropic's 1M-token context window (Claude 4 Sonnet/Opus).
   *  Sends the `context-1m-2025-08-07` beta header and scales the auto-compact
   *  threshold to 1M. Requires an eligible usage tier — leave off unless your
   *  account has 1M access, or requests overflow the real 200k cap. Default
   *  false. */
  anthropic1MContext?: boolean;
  /** Failover target: when a turn dies on a transient provider error
   *  (429/5xx/network) after every retry, the agent switches to this
   *  provider+model once per run and re-streams. Null/absent disables. */
  failoverProvider?: ProviderId | null;
  /** Model id paired with failoverProvider. */
  failoverModel?: string | null;
  /** Auto-context: when a message carries no @codebase mention, silently
   *  retrieve the top semantic-index matches for it (relevance-thresholded)
   *  and prepend them as context — Cursor's implicit retrieval. Costs an
   *  embedding call per message, so opt-in. Default false. */
  autoContext?: boolean;
  /** OS notifications for agent milestones (task finished, approval
   *  waiting, long turn done) while the window is unfocused. Default true. */
  osNotifications?: boolean;
  /** `/effort` — how hard the model reasons. Absent: the provider's own
   *  default (shared/reasoning-effort.ts). */
  reasoningEffort?: ReasoningEffort;
}

/** Status snapshot for the local HTTP API server. */
export interface ApiServerStatus {
  running: boolean;
  port: number | null;
  startedAt: number | null;
  /** Per-session FULL-scope bearer token (all routes incl. POST); null when
   *  the server is down. */
  token: string | null;
  /** Read-only bearer token — GET routes only. Hand this to dashboards and
   *  monitors so they can never drive the agent. */
  readToken: string | null;
  /** Where the server persisted the full token (the read-only one is the
   *  same path plus `-ro`); null when it is down or the write failed. The
   *  server is the only thing that knows this — it resolves against
   *  Electron's userData, which is the app's directory on the desktop and
   *  `~/.vellum/cli` under the CLI's stub — so both surfaces that tell a
   *  user how to call the API read it from here instead of each naming a
   *  path of their own. */
  tokenPath: string | null;
}

/** Portable Git auto-install progress snapshot (Windows only). */
export interface PortableGitStatus {
  state:
    | 'idle'
    | 'checking'
    | 'downloading'
    | 'extracting'
    | 'installed'
    | 'failed'
    | 'unsupported';
  downloadedBytes: number;
  totalBytes: number;
  bashPath: string | null;
  error: string | null;
}

/* ============================================================
   Vellum Pulse — live operational dashboard snapshot.

   The aggregator coalesces signals from spend / audit / git / lsp / watcher /
   background-agent / chat stores into a single read-mostly snapshot the
   renderer paints as a 9th sidebar tab. Each card maps 1:1 to a sub-object
   below. The renderer never queries individual sources — it consumes the
   snapshot. Aggregator broadcasts a fresh PulseSnapshot whenever any feeder
   store changes (debounced ~250ms on main side).
   ============================================================ */

export interface PulseSession {
  /** Active model id (e.g. "claude-opus-4-7"); null when no chat active. */
  modelId: string | null;
  /** Friendly model label for display. */
  modelLabel: string | null;
  /** Provider id ("anthropic", "openai", …). */
  provider: string | null;
  /** Active chat mode label — agent / plan / chat / debug / etc. Mirrors
   *  the ModePicker selection rather than the permission gate, since users
   *  asked which "mode" they're in, not which permissions are active. */
  mode: string;
  /** Tokens consumed in the active chat session (input + output). */
  sessionTokens: number;
}

export interface PulseSpend {
  /**
   * Today's USD spend across all chats, or undefined when the price table
   * cannot say. Optional on purpose: 0 means "a free model, and it cost
   * nothing", undefined means "nobody priced this" — and a card that prints
   * $0.00 for the second is inventing a fact. Measured setups here run 100%
   * Ollama Cloud and OpenRouter, which is exactly the unpriced case.
   */
  todayUsd?: number;
  /** Daily USD limit; null = no limit. */
  dailyLimitUsd: number | null;
  /** USD by day for the last 7 days, oldest first. Length always 7. */
  last7DaysUsd: number[];
  /** Whether spend is currently blocked. */
  blocked: boolean;
}

export interface PulseGit {
  /** Whether the current workspace is a git repo. */
  isRepo: boolean;
  /** Branch name; empty when detached. */
  branch: string;
  /** Commits ahead of upstream. */
  ahead: number;
  /** Commits behind upstream. */
  behind: number;
  /** Number of staged + unstaged tracked files. */
  dirtyCount: number;
  /** Number of untracked files. */
  untrackedCount: number;
}

export interface PulseLsp {
  /** Workspace-wide diagnostic counts. */
  errors: number;
  warnings: number;
  info: number;
  /** Hint-level diagnostics (style, naming, etc). */
  hints: number;
}

export interface PulseAudit {
  /** Writes/edits/reads in the last 60 minutes. */
  writesLastHour: number;
  editsLastHour: number;
  readsLastHour: number;
  /** Total LLM requests in the last 60 minutes. */
  llmRequestsLastHour: number;
  /**
   * Share of prompt tokens the provider served from its own cache, 0..1, over
   * the requests in that hour that reported caching at all. `null` when none
   * of them did — the distinction that makes the number worth having, since a
   * provider that stays silent and a provider that never hits both look like
   * zero otherwise.
   *
   * About half of every agent turn is the same system prompt and tool
   * definitions. That prefix is kept byte-stable on purpose; this says whether
   * it is buying anything.
   */
  promptCacheRate: number | null;
  /**
   * How many DISTINCT system prompts went out in that hour.
   *
   * This is what makes the rate above actionable. A low cache rate with one
   * prefix means the provider is not caching and there is nothing to do; a
   * low rate with twelve means WE moved the prefix and the cache never had
   * a chance. Those are opposite problems and looked identical before.
   *
   * `null` when no request in the window recorded a prefix hash — records
   * written before the field existed.
   */
  distinctPrefixes: number | null;
  /**
   * Median time-to-first-token over the last hour's requests, ms. Null when
   * no request this hour carried the measurement. Request duration mixes the
   * provider's queue with the length of the answer; this is the half the
   * user waits through in silence, and the half prompt caching can change.
   */
  ttftP50Ms: number | null;
}

export interface PulseWatcherEntry {
  /** Workspace-relative path. */
  path: string;
  /** Event type. */
  kind: 'created' | 'modified' | 'deleted';
  /** Unix ms of the event. */
  ts: number;
}

export interface PulseAgentEntry {
  id: string;
  /** Short title. */
  title: string;
  /** Status — running tasks pulse, completed tasks freeze. */
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  /** Unix ms of state change (for sorting). */
  ts: number;
}

export interface PulseActivityBucket {
  /** Bucket boundary, unix ms — start of the 5-minute window. */
  ts: number;
  /** Activity score for that window (chats sent + diffs + writes weighted). */
  score: number;
}

export interface PulseSnapshot {
  /** Unix ms when this snapshot was assembled. */
  ts: number;
  session: PulseSession;
  spend: PulseSpend;
  git: PulseGit;
  /** Null when nobody answered: the diagnostics bridge asks the renderer
   *  for its Monaco markers, and a timeout or a closed window is not the
   *  same fact as a clean workspace. */
  lsp: PulseLsp | null;
  audit: PulseAudit;
  /** Last 10 watcher events, newest first. */
  watcher: PulseWatcherEntry[];
  /** Active + recent agents (max 8). */
  agents: PulseAgentEntry[];
  /** 12 buckets of 5min each → last 60 minutes. Oldest first. */
  activity: PulseActivityBucket[];
  /** Busiest tools in this workspace (all-time), max 5. */
  toolStats: PulseToolStat[];
  /**
   * Which model has been failing which tool here, worst first.
   *
   * The one question the model picker cannot answer today: ten models are in
   * rotation and nothing says which of them actually completes agentic work in
   * this repo. Ranked by error rate, not volume — the model you use most is the
   * one you already trust.
   */
  modelToolStats: PulseModelToolStat[];
  /**
   * Crashes in the last seven days, grouped by what failed.
   *
   * The crash log had existed for months with nothing reading it; a CSP rule
   * that broke syntax highlighting in every release sat in there as five
   * identical lines until someone opened the file by hand. This is the count
   * a person actually sees.
   */
  crashes: PulseCrashSummary;
}

export interface PulseCrashSummary {
  windowMs: number;
  total: number;
  classes: Array<{ message: string; count: number; lastTs: number; source: 'main' | 'renderer' }>;
}

export interface PulseModelToolStat {
  model: string;
  tool: string;
  calls: number;
  /** 0..1 fraction of calls that errored. */
  errorRate: number;
  /** Estimated tokens this tool's result adds per call under this model. */
  avgTokens: number;
}

export interface PulseToolStat {
  tool: string;
  calls: number;
  /** 0..1 fraction of calls that errored. */
  errorRate: number;
  avgMs: number;
  /** Estimated tokens this tool's result adds to the context per call. The
   *  harness is input-bound, so this is the number that says where the
   *  context actually goes. */
  avgTokens: number;
}

/* ============================================================
   Agent task plan (update_plan tool → PlanTracker widget)      */
/* ============================================================ */



/* ── Intent-grouped diff review ─────────────────────────────────────────── */

/** One coherent purpose spanning one or more files in the working-tree diff. */
export interface IntentGroup {
  /** One-sentence statement of what this group of changes does. */
  thesis: string;
  kind: 'feat' | 'fix' | 'refactor' | 'rename' | 'test' | 'docs' | 'style' | 'chore';
  /** Repo-relative paths, verbatim from the diff headers. */
  files: string[];
  /** True when behaviour meaningfully changes (auth, data, control flow). */
  loadBearing: boolean;
  /** The model's own certainty that the thesis matches the diff. */
  confidence: 'high' | 'medium' | 'low';
}

/** Result of grouping the workspace diff by intent (fast-model call). */
export interface IntentGroupResult {
  groups: IntentGroup[];
  /** True when the diff was capped before grouping — coverage is partial. */
  truncated: boolean;
}
