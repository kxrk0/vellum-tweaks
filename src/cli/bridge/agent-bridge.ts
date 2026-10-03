/**
 * agent-bridge — assembles the `Agent` a remote runner (`vellum serve`)
 * dispatches its turns into.
 *
 * Nobody sits at this session: every turn arrives over HTTP and every ask is
 * answered by `agent.ts` with a refusal, because there is no one to ask. The
 * deps are the desktop's set — redaction, egress, hooks, policy, snapshots,
 * compaction, child agents — because a fleet task on the runner spreads them
 * (`agentDeps()`), and a dep left out here removes its feature there.
 */

import { loadMain } from './main-modules';
import path from 'node:path';
import type { AgentBridgeOptions, ModeId, ProviderId } from '../types';
import {
  getCliPersistence,
  workspaceIdFor,
  readLastChatId,
  writeLastChatId,
  closeCliPersistence,
} from './persistence';
import { unattendedDiffDecision } from './diff-handler';
import { createShellRunner } from './shell-runner';
import { checkCliTurn, followTurnWithCheck } from './turn-check';
import { AutoFixBudget } from '../../main/ipc/auto-fix-budget';
import { wrapContext } from '@shared/context-envelope';
import { gateUserPrompt, BLOCKED_BY_HOOK } from './prompt-gate';
import { fireSessionStart, fireSessionEnd } from './session-hooks';
import { loadOrgGate, policyDocument } from './org-policy';
import { installCliEgress } from './egress';
import { createCliLsp, bindLsp, stopLsp } from './cli-lsp';
import { createCliArchitecture } from './cli-architecture';
import { cliSessionRemove } from './session-remove';
import { cliTools } from './cli-tools';
import type { SessionControl } from '../../main/tools/types';
import { readSecret, cliSecretStore } from './secret-store';
import { readPrefs } from './prefs-store';
import { isReasoningEffort } from '@shared/reasoning-effort';
import { envVarFor } from './provider-catalog';

import type { AgentEvent } from '../../main/agent/agent';
import type { Message } from '../../main/providers/types';
import type { RestoreOutcome, OrgPolicy } from '@shared/types';
import { buildSessionReader } from '../../main/tools/session-reader';

/** The title a runner chat carries until its first prompt names it. */
const RUNNER_CHAT_TITLE = 'Runner session';

export interface AgentBridge {
  /** Persisted chat session id (`null` when persistence couldn't open). */
  chatId: string | null;
  submit(text: string): Promise<void>;
  abort(): void;
  on(fn: (e: AgentEvent) => void): () => void;
  /** The deps this session's Agent runs on, live — what a fleet task on
   *  `vellum serve` spreads, so it inherits the redaction, hooks, policy and
   *  permission engine rather than a hand-built second set. */
  agentDeps(): Record<string, unknown>;
  /** The SpendManager this session rolls its usage up through, for a host
   *  that serves it over HTTP. Null when the audit log could not be opened. */
  spend: unknown;
  /** Ends the turn, hands back the shells the agent started, closes the
   *  sidecar. ASYNC because of the middle one: `killProcessTree` spawns
   *  `taskkill` on Windows, and a spawn requested but not yet made does not
   *  survive the `process.exit` that follows a shutdown — so a caller that
   *  fires and forgets this leaves the tree standing. */
  shutdown(): Promise<void>;
}

/**
 * Scan the workspace's DNA and write it where the agent reads it.
 *
 * `agent.ts` builds the prompt's DNA section from `load(root)`, so a scan
 * that is not saved is a scan nobody sees. Failure is swallowed on purpose
 * — a fingerprint is a nicety and a runner must still start without one — but
 * it is swallowed for a call that can actually succeed, which is the part
 * that was missing.
 */
async function scanAndSaveDna(
  scanner: { scan(root: string): Promise<unknown>; save(dna: unknown): Promise<void> },
  root: string | null
): Promise<void> {
  if (!root) return;
  try {
    await scanner.save(await scanner.scan(root));
  } catch {
    /* no fingerprint this session */
  }
}
function resolveApiKey(provider: ProviderId): string {
  const envVar = envVarFor(provider);
  if (envVar === undefined) {
    throw new Error(
      `Unknown provider: ${provider}. Valid: anthropic openai google openrouter groq deepseek ollama`
    );
  }
  // Env var first, then ~/.vellum/cli/secrets.json.
  const key = readSecret(provider);
  if (!key) {
    throw new Error(
      `No key for ${provider}. Set ${envVar} in the environment this runner starts in.`
    );
  }
  return key;
}

interface ProviderRegistry {
  getProvider(id: string): unknown;
}
interface ModesMod {
  getMode(name: string): unknown;
}
interface ToolsMod {
  toolsForMode(mode: unknown): Array<{ definition: { name: string } }>;
}

function filterCliTools(allTools: Array<{ definition: { name: string } }>): typeof allTools {
  // `sessions: true` — this path opens the CLI database, binds it to the
  // workspace and hands the Agent a real `SessionControl`. `vellum task`
  // opens none, which is why the list takes the answer rather than assuming.
  return cliTools(allTools, { sessions: true });
}

export async function createAgentBridge(opts: AgentBridgeOptions): Promise<AgentBridge> {
  if (!opts.provider) {
    throw new Error('No provider configured. Pass --provider <id> --model <id>.');
  }
  if (!opts.model) {
    throw new Error('No model configured. Pass --provider <id> --model <id>.');
  }
  let providerId: ProviderId = opts.provider;
  let apiKey = resolveApiKey(providerId);
  let model: string = opts.model;
  const modeId: ModeId = opts.mode ?? 'agent';

  const providerRegistry = (await loadMain('providers/registry.ts')) as ProviderRegistry;
  const provider = providerRegistry.getProvider(providerId);
  if (!provider) throw new Error(`Provider '${providerId}' not found in registry`);

  const agentMod = await loadMain('agent/agent.ts');
  const { Agent } = agentMod as { Agent: new (deps: unknown) => unknown };

  // The read-before-edit invariant needs somewhere to keep its snapshots, and
  // the gate reads `ctx.fileStateTracker && !hasBeenRead(...)` — so with no
  // tracker it does not fail, it does nothing. Both CLI paths shipped without
  // one, which made the whole invariant a no-op in the process `npm run eval`
  // drives.
  const trackerMod = (await loadMain('agent/file-state-tracker.ts')) as {
    FileStateTracker: new () => unknown;
  };
  const fileStateTracker = new trackerMod.FileStateTracker();

  // `redactSecrets` defaults to TRUE, and agent.ts guards the whole redaction
  // step behind `if (this.deps.privacy)` — so an absent manager does not turn
  // redaction off, it removes it. Every outbound prompt carried whatever the
  // model had read: `sk-…`, `AKIA…`, `ghp_…`, private keys, env values.
  // Settings load from the CLI home in the background; DEFAULTS apply until
  // they land, which is the safe direction to be wrong in.
  const privacyMod = (await loadMain('privacy/privacy-manager.ts')) as {
    PrivacyManager: new () => {
      load(): Promise<void>;
      applyOrgPolicy(policy: OrgPolicy | null): void;
      shouldBlock(host: string): boolean;
      setManifestHosts(hosts: string[]): void;
    };
  };
  const privacy = new privacyMod.PrivacyManager();
  void privacy.load().catch(() => {});

  // The machine's enterprise policy, loaded before anything it governs is
  // built. `main/index.ts` applies it to the permission engine and the
  // privacy manager at boot; neither is reached by filtering tools, because
  // `forcePermissionMode` LOCKS the engine and `forceLocalOnly` /
  // `forceRedactSecrets` / `disableTelemetry` are overrides the privacy
  // manager merges in `get()`. Null is a real value here: it is how a
  // withdrawn policy stops applying.
  const orgGate = await loadOrgGate();
  privacy.applyOrgPolicy(policyDocument(orgGate));

  // `shouldBlock` decides, and `installEgressGate` is the only thing that
  // ASKS it. `main/index.ts` installed it; `src/cli` named neither, so
  // local-only mode — a toggle in Settings, and a field an org policy can
  // FORCE — redacted the prompt and then sent it to the cloud anyway. It
  // brings the workspace's committed `allowedHosts` with it: half a gate is
  // worse than none.
  await installCliEgress(privacy, opts.workspace);

  const modesMod = (await loadMain('agent/modes.ts')) as ModesMod;
  const mode = modesMod.getMode(modeId);
  if (!mode) throw new Error(`Unknown mode: ${modeId}`);

  const toolsMod = (await loadMain('tools/registry.ts')) as ToolsMod;
  const wsMod = await loadMain('workspace/service.ts');
  const workspace = new wsMod.WorkspaceService();
  workspace.setRoot(opts.workspace);

  const tools = filterCliTools(toolsMod.toolsForMode(mode));

  // Every write is decided by mode: there is no one to show a diff to.
  const diffQueue = {
    request: async (payload: { id?: string }) => ({
      id: payload.id ?? 'runner-unattended',
      decision: unattendedDiffDecision(modeId),
    }),
    resolve: () => {},
    pendingCount: () => 0,
  };

  const terminal = createShellRunner(workspace.getRoot() ?? process.cwd());

  // Persistence — the runner continues the workspace's last chat, so a
  // restart does not split one conversation across two transcripts.
  let persistence: ReturnType<typeof getCliPersistence> | null = null;
  let chatId: string | null = null;
  try {
    persistence = getCliPersistence();
    const workspaceId = workspaceIdFor(opts.workspace);
    const last = readLastChatId(opts.workspace);
    if (last && persistence.getChat(last)) chatId = last;
    else chatId = persistence.createChat(workspaceId, RUNNER_CHAT_TITLE).id;
    persistence.updateChat(chatId, { provider: providerId, model, mode: modeId });
  } catch {
    persistence = null;
    chatId = null;
  }

  // A no-op BrowserWindow stub for subsystems (Compactor, MCP) that
  // still call `webContents.send` for IPC broadcasts.
  const stubWindow = {
    isDestroyed: () => false,
    webContents: { send: () => {} },
  } as unknown;

  // LLM audit log — pulled up so spend manager (below) can subscribe.
  let auditLog: { record: (r: unknown) => Promise<unknown>; list: (opts?: unknown) => Promise<unknown[]> } | null = null;
  try {
    const auditMod = await loadMain('privacy/llm-audit-log.ts');
    const AuditClass = auditMod.LLMAuditLog as new () => typeof auditLog;
    auditLog = new AuditClass() as never;
  } catch {
    auditLog = null;
  }

  // SnapshotStore — per-turn workspace state captures (Phase 22).
  // Needs both an open DB handle and the WorkspaceService; only
  // wires up when persistence is available.
  type SnapshotEntry = { id: string; turnIndex: number; ts: number; size: number };
  type SnapshotStoreLike = {
    setWorkspace(root: string | null): void;
    capture(
      chatId: string,
      turnIndex: number,
      kind?: 'turn' | 'checkpoint'
    ): Promise<SnapshotEntry>;
    enforceLimit(chatId: string, max: number): void;
    purgeChat(chatId: string): void;
    list(chatId: string): SnapshotEntry[];
    restore(snapshotId: string): Promise<RestoreOutcome>;
  };

  // `AgentDeps.claudemd` is the only thing that puts the CLAUDE.md / AGENTS.md
  // cascade in the system prompt. Without it the CLI ran with none of the
  // project's own instructions.
  const claudemdMod = (await loadMain('agent/claudemd-loader.ts')) as {
    ClaudeMdLoader: new (win: unknown) => {
      load(root: string | null): Promise<unknown>;
      watch(root: string | null): void;
      setHooks(hooks: { fire(event: 'InstructionsLoaded', payload: Record<string, unknown>): Promise<unknown> } | null): void;
    };
  };
  const claudemd = new claudemdMod.ClaudeMdLoader(stubWindow);
  // The cascade is read below, once the hook manager exists: a load is
  // what announces InstructionsLoaded, and the agent reads `getCached()`
  // per turn rather than loading, so nothing in between needs it warm.

  // `.vellum/rules/` — path-scoped rules the agent picks up via the system
  // prompt. Without a loader nothing picks them up. `setWorkspace` does the
  // load and starts the watcher.
  const rulesMod = (await loadMain('rules/loader.ts')) as {
    RulesLoader: new (win: unknown) => { setWorkspace(root: string | null): void };
  };
  const rules = new rulesMod.RulesLoader(stubWindow);
  rules.setWorkspace(workspace.getRoot());

  // The seatbelt. `agent.ts` runs its permission check inside
  // `if (this.deps.permissionEngine && tool)`, so no engine is not
  // "permissions off" — it is the check absent, and `classifyDanger`
  // (which fires EVEN in bypass mode, for catastrophe-class lines like
  // `rm -rf /`) never ran. The engine is pure and defaults to
  // `bypass-permissions`, so it changes nothing but that gate.
  //
  // A runner is unattended, so an `ask` has one honest answer and
  // `agent.ts` gives it: with no approval queue, a refusal, because there
  // is nobody to ask.
  let permissionEngine: unknown = undefined;
  try {
    const permMod = (await loadMain('permissions/permission-engine.ts')) as {
      PermissionEngine: new () => unknown;
    };
    permissionEngine = new permMod.PermissionEngine();
  // The forced half of the same policy. `main/index.ts` applies it to both
  // of these at boot; neither is reached by filtering tools, because
  // `forcePermissionMode` locks the engine and `forceLocalOnly` /
  // `forceRedactSecrets` / `disableTelemetry` are overrides the privacy
  // manager merges in `get()`. Null is a real value here: it is how a
  // withdrawn policy stops applying.
    (permissionEngine as { applyOrgPolicy(p: unknown): void }).applyOrgPolicy(
      policyDocument(orgGate)
    );
  } catch {
    permissionEngine = undefined;
  }

  let snapshotStore: SnapshotStoreLike | null = null;
  if (persistence) {
    try {
      const snapMod = await loadMain('snapshots/store.ts');
      // SnapshotStore is constructed with (db, workspace). Pull the db
      // out of ChatPersistence via a back-channel — both ride on the
      // same handle.
      const dbHandle = (persistence as unknown as { db?: unknown }).db ?? null;
      if (dbHandle) {
        const SnapshotStoreClass = snapMod.SnapshotStore as new (db: unknown, ws: unknown) => SnapshotStoreLike;
        snapshotStore = new SnapshotStoreClass(dbHandle, workspace);
        snapshotStore.setWorkspace(opts.workspace);
      }
    } catch {
      snapshotStore = null;
    }
  }

  // SkillLoader — discovers `*.md` skills in global + workspace +
  // plugin dirs so `run_skill` works.
  type SkillEntry = { id: string; name: string; description: string; source: string };
  type SkillLoaderLike = {
    loadAll(): Promise<SkillEntry[]>;
    list(): SkillEntry[];
    setWorkspace(root: string | null): void;
  };
  let skillLoader: SkillLoaderLike | null = null;
  try {
    const skillMod = await loadMain('skills/loader.ts');
    const SkillLoaderClass = skillMod.SkillLoader as new (mainWindow: unknown) => SkillLoaderLike;
    skillLoader = new SkillLoaderClass(stubWindow);
    // `loadWorkspace()` opens `${workspaceRoot}/.vellum/skills` and answers
    // `[]` while that is null — which is what it starts as, since only this
    // call ever sets it. Measured against the real loader: unbound 0
    // workspace skills, bound 1, the one sitting in the folder.
    skillLoader.setWorkspace(workspace.getRoot());
    void skillLoader.loadAll().catch(() => {});
  } catch {
    skillLoader = null;
  }

  // Which tools fail HERE, and the line that tells the model so.
  //
  // `hints()` turns a fault rate past 30% into a system-prompt line naming
  // the shape that tool keeps hitting — the module's own argument is that a
  // rate alone teaches hesitation while a shape teaches the model to stop
  // writing the thing that fails. Both halves reach the model only through
  // `deps.toolHints`, and nothing accumulates without `deps.toolMetrics`, so
  // the CLI adapted to no workspace at all.
  //
  // `record()` is in-memory and the constructor is one small JSON read.
  let toolMetrics: {
    record: (...a: unknown[]) => void;
    hints: (root: string | null, model?: string) => string[];
    flush: () => void;
  } | null = null;
  try {
    const metricsMod = await loadMain('telemetry/tool-metrics.ts');
    const electron = await import('electron');
    toolMetrics = new metricsMod.ToolMetricsStore(
      path.join(electron.app.getPath('userData'), 'tool-metrics.json')
    );
  } catch {
    toolMetrics = null;
  }

  // The repository's load-bearing walls.
  //
  // `coreFiles` is in-degree over the import graph — "start here" without a
  // symbol map's token cost — and the graph also answers `dependents(path)`
  // when `buildWorkingSet` asks which files a change reaches. Both are
  // orientation, both stop once a working set exists, and neither path had
  // them.
  //
  // The build scales with the project rather than charging a flat toll:
  // measured, 4 files build in 2ms and yield NO core files, while this
  // repository's 1,379 build in 399ms and yield 8 lines. A small project pays
  // nothing and is told nothing; a large one pays 400ms against a turn that
  // costs seconds.
  //
  // `watch()` is deliberately NOT called. It is a separate method from
  // `build()`, so the store is usable without opening a chokidar handle —
  // and the most-imported files of a repository do not move inside one
  // session.
  let graphStore: {
    build: (root: string) => Promise<void>;
    coreFiles: (limit?: number) => string[];
    dependents: (rel: string, transitive?: boolean) => string[];
  } | null = null;
  try {
    const parserMod = await loadMain('dependency-graph/parser.ts');
    const storeMod = await loadMain('dependency-graph/store.ts');
    const parser = new parserMod.DependencyGraphParser(workspace);
    const store = new storeMod.DependencyGraphStore(parser, stubWindow);
    const root = workspace.getRoot();
    // NOT awaited, the same trade the churn section makes here: a runner
    // session has a turn two, so a 400ms build belongs off the path to turn one.
    if (root) void store.build(root).catch(() => {});
    graphStore = store;
  } catch {
    graphStore = null;
  }

  // Where regressions cluster — the repo-wide orientation the first turns of
  // a session spend their tokens on, before a working set exists.
  //
  // The SYNC shape here on purpose, which is what the desktop uses: it reads
  // a 30-minute cache and kicks one background refresh, so turn one may go
  // without the section and every later one has it. A runner session is many
  // turns, so that costs nothing. `vellum task` cannot take that trade — it warms the
  // value instead, and `warmChurn` exists for exactly that difference.
  let churnGit: { churnSummary: (root: string) => string[] } | null = null;
  try {
    const gitSvcMod = await loadMain('git/service.ts');
    churnGit = new gitSvcMod.GitService();
  } catch {
    churnGit = null;
  }

  // The hidden middle of an overflowing tool result.
  //
  // `agent.ts` reads `store ? (await store.bound(…)).content :
  // truncateToolOutput(r.content)` — so an absent store is not "no overflow
  // handling", it is trimming with nothing kept: a 500 KB build log comes back
  // as head and tail and the part that mattered is gone for good.
  //
  // The mount is half the fix. The preview the model reads says
  // `read_file "//tool-output/<file>"`, and that path resolves only through
  // `setManagedReadDir` — saving without registering it would be worse than
  // not saving, since the model would be told to open a file it cannot.
  //
  // Costs nothing until something overflows: `bound()` hands short output
  // straight back and writes only when trimming would really remove something.
  // The sweep is the 7-day retention the desktop runs on boot.
  let toolOutputStore: { bound: (c: string, id: string) => Promise<{ content: string }> } | null =
    null;
  try {
    const outMod = await loadMain('tools/output-store.ts');
    const store = outMod.ToolOutputStore.default();
    workspace.setManagedReadDir(outMod.MOUNT, store.directory);
    void store.sweep().catch(() => {});
    toolOutputStore = store;
  } catch {
    toolOutputStore = null;
  }

  // MCPManager — the workspace's and the user's MCP servers, merged.
  type MCPManagerLike = {
    loadConfig(root?: string | null): Promise<void>;
    startAll(): Promise<void>;
    start(name: string): Promise<void>;
    stop(name: string): Promise<void>;
    getStatuses(): Array<{ name: string; state: string; toolCount: number }>;
  };
  let mcpManager: MCPManagerLike | null = null;
  try {
    const mcpMod = await loadMain('mcp/manager.ts');
    const MCPManagerClass = mcpMod.MCPManager as new (mainWindow: unknown) => MCPManagerLike;
    mcpManager = new MCPManagerClass(stubWindow);
    await mcpManager.loadConfig(opts.workspace);
    void mcpManager.startAll();
  } catch {
    mcpManager = null;
  }

  // HookManager — runs user automations on agent lifecycle events
  // (PreToolUse, PostToolUse, SessionStart, etc.). Config lives at
  // `~/.vellum/cli/hooks.json` via the shared loader.
  type HookManagerLike = {
    load(): Promise<void>;
    setWorkspace(root: string | null): void;
    list(): Array<{ event: string; pattern?: string; command: string }>;
    /** Narrowed to what a caller READS. `Promise<unknown>` meant TypeScript
     *  checked no verdict at all — the hand-mirror fault `bridge-shapes.test.ts`
     *  exists for — so a hook's `block` could be dropped and still compile. */
    fire(
      event: string,
      payload: Record<string, unknown>
    ): Promise<{ outcome?: string; reason?: string } | null>;
  };
  let hookManager: HookManagerLike | null = null;
  try {
    const hookMod = await loadMain('hooks/manager.ts');
    const HookManagerClass = hookMod.HookManager as new (mainWindow: unknown) => HookManagerLike;
    hookManager = new HookManagerClass(stubWindow);
    // A hook's command defaults to `workspaceRoot ?? process.cwd()`, and
    // nothing here ever set the root — so a hook ran in the directory the
    // CLI was LAUNCHED from, not the one the agent is editing. `main/index.ts`
    // binds it at boot and again on every workspace change.
    hookManager.setWorkspace(workspace.getRoot());
    await hookManager.load();
  } catch {
    hookManager = null;
  }

  // A forbidden provider or model is refused HERE rather than by filtering
  // tools, because this host has already picked one.
  const modelBlocked = orgGate.refuseModel(providerId, model);
  if (modelBlocked) throw new Error(modelBlocked);

  // The session exists from here. Awaited, not `void`ed as the window does:
  // a hook that prepares the workspace has to finish before the first turn
  // reads it, and `HookManager`'s own per-handler timeout bounds the wait.
  await fireSessionStart(hookManager);

  // InstructionsLoaded, then the first read of the cascade. `watch` also
  // loads, so the explicit load is what makes the failure visible: it is
  // awaited and the watcher's is not.
  claudemd.setHooks(hookManager);
  await claudemd.load(workspace.getRoot()).catch(() => {});
  claudemd.watch(workspace.getRoot());

  // DNAScanner — workspace fingerprint (naming conventions, test
  // framework). Feeds the system prompt so suggestions match the
  // codebase house style.
  // Hand-written against `dna/scanner.ts`, which this module reaches by
  // dynamic import. Every member here was wrong in a way nothing could see:
  // it declared `get()`, which the class has never had, and `scan()` with no
  // arguments, which the class requires a workspace root for. Measured: the
  // argument-less call REJECTS with `The "path" argument must be of type
  // string. Received undefined` — straight into the `.catch(() => {})`
  // below. `bridge-shapes.test.ts` now holds every *Like against its class.
  type DNAScannerLike = {
    scan(workspaceRoot: string): Promise<unknown>;
    save(dna: unknown): Promise<void>;
    load(workspaceRoot: string): Promise<unknown>;
  };
  /**
   * Can this machine talk to git, and as whom.
   *
   * Four lines in the prompt — branch, the ahead/behind gap, the remotes, who
   * is signed in, and `connectionGap`'s ONE blocking fact — replacing three
   * shell calls the model would otherwise spend a turn on, and stopping a push
   * that was always going to fail. The desktop has had it; the CLI, which is
   * where the agent drives git by shell, had not.
   *
   * `snapshot()` is SYNC and never shells on the prompt's critical path: a
   * cold cache answers null and kicks one background probe, so turn one of a
   * session may go without the section and every later one has it. That is
   * free here and is why `vellum task`, which is a single turn, does not get
   * this — it would have to await the probe, measured at 804ms on every
   * one-shot run.
   *
   * `token()` answers null: the CLI's secret store is keyed by provider and
   * has no PAT tier, and gh keeps its own credential in the OS keyring.
   */
  type GitConnLike = {
    snapshot(): unknown;
    status(force?: boolean): Promise<unknown>;
  };
  let gitConnection: GitConnLike | null = null;
  let forPrompt: ((c: unknown) => unknown) | null = null;
  try {
    const connMod = await loadMain('git/connection.ts');
    forPrompt = connMod.gitConnectionForPrompt as (c: unknown) => unknown;
    gitConnection = new connMod.GitConnectionService({
      root: () => workspace.getRoot(),
      token: async () => null,
    }) as GitConnLike;
    // Warm it in the background so turn two has the section. Not awaited:
    // the server should not wait on a git probe to start listening.
    void gitConnection.status().catch(() => undefined);
  } catch {
    gitConnection = null;
    forPrompt = null;
  }

  let dnaScanner: DNAScannerLike | null = null;
  try {
    const dnaMod = await loadMain('dna/scanner.ts');
    const gitMod = await loadMain('git/service.ts');
    const DNAScannerClass = dnaMod.DNAScanner as new (
      workspace: unknown,
      git: unknown
    ) => DNAScannerLike;
    // The second argument is a GitService — `detectRecentPatterns` calls
    // `this.git.for(root)`. The stub WINDOW used to be passed here, which is
    // how a scan that could not work also could not say so.
    dnaScanner = new DNAScannerClass(workspace, new gitMod.GitService());
    // Kick off but don't block boot, and SAVE what it finds: `agent.ts`
    // builds the prompt's DNA section from `load(root)`, so a scan whose
    // result is discarded leaves that section empty forever.
    void scanAndSaveDna(dnaScanner, workspace.getRoot());
  } catch {
    dnaScanner = null;
  }

  // SpendManager — daily / monthly token cap with usage rollups.
  // Constructor takes ONE arg (the audit log); earlier we accidentally
  // passed (stubWindow, auditLog) which made `this.auditLog` point at
  // the stub and broke every subsequent .list() call.
  // Hand-written against `spend/spend-manager.ts`, which this module reaches
  // by dynamic import — so TypeScript checks the SHAPE and not the class.
  // It used to declare `getStatus()`, which SpendManager has never had: the
  // call returned undefined and `?? null` made that look deliberate.
  // `bridge-shapes.test.ts` now holds this type against the real class.
  type SpendManagerLike = {
    status(): Promise<unknown>;
    dailySeries(days: number): Promise<unknown>;
    assertNotBlocked(): void;
    load?: () => Promise<void>;
  };
  let spendManager: SpendManagerLike | null = null;
  if (auditLog) {
    try {
      const spendMod = await loadMain('spend/spend-manager.ts');
      const SpendManagerClass = spendMod.SpendManager as new (auditLog: unknown) => SpendManagerLike;
      spendManager = new SpendManagerClass(auditLog);
      void spendManager.load?.();
    } catch {
      spendManager = null;
    }
  }

  // Memory store — the feed for the agent's system-prompt memory section.
  // Lives at
  // `~/.vellum/cli/projects/<workspace-hash>/memory/<id>.md`.
  type MemoryStoreLike = {
    setWorkspace(root: string | null): void;
    list(): Promise<{ entries: Array<{ id: string; name: string; description: string; type: string; updatedAt: number }> }>;
    save(input: { id: string; name: string; description: string; type: string; pinned: boolean; body: string }): Promise<{ id: string }>;
    delete(id: string): Promise<void>;
  };
  let memoryStore: MemoryStoreLike | null = null;
  try {
    const memMod = await loadMain('memory/store.ts');
    const MemoryStoreClass = memMod.MemoryStore as new (mainWindow: unknown) => MemoryStoreLike;
    memoryStore = new MemoryStoreClass(stubWindow);
    memoryStore.setWorkspace(opts.workspace);
  } catch {
    memoryStore = null;
  }

  // The two tools that read `ctx.lsp` — `read_file`'s outline on a cut file
  // and `replace_in_file`'s pre-flight diagnostics — had neither here. Bound
  // in the background because a tsserver boot must not sit in front of the
  // first prompt.
  const lsp = await createCliLsp();
  void bindLsp(lsp, opts.workspace);

  // `.vellum/architecture.yaml` rides in the repository and did nothing here.
  // Both write tools read this before they propose a diff, and an absent one
  // is not "no rules declared" — it removes the check.
  const architecture = await createCliArchitecture(workspace, graphStore, stubWindow);
  architecture?.setWorkspace(opts.workspace);

  /**
   * TYPED, and that is the fix as much as `remove` is.
   *
   * `buildSessionReader` answers `Omit<SessionControl, 'send' | 'remove'>`, so
   * the contract already said both were this host's job — and `remove` was
   * missing for as long as the tool has been on the CLI, because `agentDeps`
   * below is a `Record<string, unknown>` handed to a constructor cast to
   * `new (deps: unknown)`. Nothing compared the literal to anything. The model
   * met it at the worst point: `delete` refuses without `confirm: true`, so by
   * the time `sessions.remove is not a function` fired the user had already
   * been asked and had said yes.
   */
  const sessionControl: SessionControl = {
    ...buildSessionReader({
      persistence: persistence ?? null,
      current: () => chatId ?? null,
    }),
    send: async (target: string) => ({
      ok: false,
      queued: false,
      error:
        target === chatId
          ? 'That is this session — say it here instead.'
          : 'The CLI runs one session, so there is nobody to send to. Read the other chat with action "read"; only the desktop app has live sessions to steer.',
    }),
    remove: cliSessionRemove({
      persistence,
      snapshots: snapshotStore,
      current: () => chatId ?? null,
    }),
  };

  const agentDeps: Record<string, unknown> = {
    fileStateTracker,
    privacy,
    ...(lsp ? { lsp } : {}),
    ...(architecture ? { architectureValidator: architecture.validator } : {}),
    // Built forty lines above, loaded, and until now handed only to `/skills`.
    // `AgentDeps.skillLoader` is the one place it reaches the model: without
    // it `run_skill` answers "Skills are not available in this session", the
    // write gate matches an empty list, a skill's declared tools never appear
    // and its turn-end checks never run — while `/skills` listed them.
    skillLoader: () => skillLoader ?? undefined,
    claudemd,
    rules,
    ...(toolOutputStore ? { toolOutputStore } : {}),
    ...(graphStore
      ? { dependencyGraph: graphStore, coreFiles: () => graphStore!.coreFiles() }
      : {}),
    ...(churnGit
      ? { churn: () => (workspace.getRoot() ? churnGit!.churnSummary(workspace.getRoot()!) : []) }
      : {}),
    ...(toolMetrics
      ? {
          toolMetrics,
          toolHints: (model?: string) => toolMetrics!.hints(workspace.getRoot(), model),
        }
      : {}),
    provider,
    apiKey,
    model,
    mode,
    tools,
    ...(orgGate.policy ? { orgPolicy: orgGate.policy } : {}),
    workspace,
    mainWindow: stubWindow,
    diffQueue,
    terminal,
    // The turn that starts a dev server is not the turn that screenshots it.
    // Without this the CLI agent read its own URL once, in the start result,
    // and had no way back to it afterwards.
    devServers: () => terminal.getDevServers(),
    ...(gitConnection && forPrompt
      ? { gitConnection: () => forPrompt!(gitConnection!.snapshot()) }
      : {}),
    chatPersistence: persistence ?? undefined,
    currentChatId: chatId ?? undefined,
    /**
     * The two keys the tool surface reaches for.
     *
     * Without this `ToolContext.secrets` is undefined, and `replace_in_file`
     * gates its fast-model RE-ANCHOR repair on exactly that — so a SEARCH
     * gone stale is repaired against the real buffer on the desktop and
     * simply fails in a terminal, on the tool that is this archive's
     * highest-volume failure at 16%.
     */
    secrets: cliSecretStore(),
    /**
     * The 1M-context opt-in, which this host could not make at all.
     *
     * Without it `StreamRequest.beta1M` is false, so the header never goes
     * out and the API caps at 200k — and `getContextWindow` reads the same
     * missing flag, so the compactor fired at 75% of 200k on a session the
     * user had paid to make five times larger. Read fresh each turn rather
     * than captured: an edit to `~/.vellum/cli/prefs.json` should take
     * effect on the next request, not the next launch.
     */
    anthropic1M: () => readPrefs().anthropic1MContext === true,
    // Read per request like the flag above.
    // prefs.json is hand-editable; a value the list does not know is no value.
    effort: () => {
      const e = readPrefs().reasoningEffort;
      return isReasoningEffort(e) ? e : undefined;
    },
    /**
     * What earlier runs in this workspace found.
     *
     * `AgentDeps.sessions` was set in exactly one place — `ipc/chat.ts` — so
     * the tool sat in the CLI's list through every run and answered
     * `not available in this host`: 1,036 characters of definition, ~259
     * tokens a request, spent on a refusal. Three of its four actions are
     * direct calls on the persistence this bridge already opens and already
     * hands the Agent, so it was one composition away rather than a feature.
     *
     * `send` is the one that stays refused, and by name: it needs live agents
     * and a steering queue, and a terminal runs one session. Answering "ok"
     * and dropping the message would be the worse half of the same gap.
     */
    sessions: sessionControl,
    auditLog: auditLog ?? undefined,
    memory: memoryStore ?? undefined,
    hooks: hookManager ?? undefined,
    dnaScanner: dnaScanner ?? undefined,
    spendManager: spendManager ?? undefined,
    mcp: mcpManager ?? undefined,
    // The per-turn safety net. `agent.ts` is the only thing that captures
    // on its own — a checkpoint before a user message and a capture after
    // every assistant turn, both gated on `snapshotStore && currentChatId`.
    // Without it `/snapshots` listed nothing unless the user had typed
    // `/snapshot` by hand, and `/rewind` could only reach a capture they
    // thought to take before the agent rewrote their files. Measured on
    // this repository: 1,392 files, 810ms cold and 215ms warm writing zero
    // new bytes, fire-and-forget either way.
    snapshotStore: snapshotStore ?? undefined,
    // The engine always; the QUEUE only where somebody can answer it.
    ...(permissionEngine ? { permissionEngine } : {}),
    // Provider failover — same semantics as the desktop app: resolved at
    // failure time from `failoverProvider` / `failoverModel` in
    // `~/.vellum/cli/prefs.json`, consulted once per run on a transient
    // pre-stream error. Mutable providerId/apiKey/model refs update so the
    // subagent factory and the compactor stay truthful.
    failover: async () => {
      const { readPrefs } = await import('./prefs-store');
      const prefs = readPrefs();
      const fbProvider = prefs.failoverProvider as ProviderId | undefined;
      const fbModel = prefs.failoverModel;
      if (!fbProvider || !fbModel) return null;
      if (fbProvider === providerId && fbModel === model) return null;
      const p = providerRegistry.getProvider(fbProvider);
      if (!p) return null;
      let key: string;
      try {
        key = resolveApiKey(fbProvider);
      } catch {
        return null;
      }
      providerId = fbProvider;
      apiKey = key;
      model = fbModel;
      return { provider: p, apiKey: key, model: fbModel };
    },
  };

  type AgentLike = {
    sendMessage: (text: string) => Promise<void>;
    abort: () => void;
    reset: () => void;
    on: (fn: (e: AgentEvent) => void) => () => void;
    getHistory: () => readonly Message[];
    updateDeps: (patch: Record<string, unknown>) => void;
    getContextWindow: () => number;
    filesTouchedThisTurn: () => string[];
  };
  const agent = new Agent(agentDeps) as unknown as AgentLike & {
    replaceHistory?: (m: Message[]) => void;
  };

  if (persistence && chatId) {
    try {
      const prior = persistence.loadHistory(chatId);
      if (prior.length > 0 && typeof agent.replaceHistory === 'function') {
        agent.replaceHistory(prior);
      }
    } catch {
      /* fresh session */
    }
  }

  // ── SubagentManager — multitask-mode parallel child agents ────────
  type SubagentManagerLike = {
    dispatch(type: string, prompt: string, modelOverride?: string): Promise<string>;
    list(): Array<{
      id: string;
      agentType: string;
      prompt: string;
      status: string;
      startedAt: number;
      model: string;
    }>;
    abort(id: string): void;
    abortAll(): void;
  };
  let subagentManager: SubagentManagerLike | null = null;
  try {
    const subMod = await loadMain('agent/subagent-manager.ts');
    const SubagentManagerClass = subMod.SubagentManager as new (
      factory: () => unknown,
      mainWindow: unknown
    ) => SubagentManagerLike;
    // Factory rebuilds AgentDeps each call so a failover
    // is reflected in child agents too.
    subagentManager = new SubagentManagerClass(() => {
      const p = providerRegistry.getProvider(providerId);
      const m = modesMod.getMode(modeId);
      return {
        provider: p,
        apiKey,
        model,
        mode: m,
        tools: filterCliTools(toolsMod.toolsForMode(m)),
        workspace,
        mainWindow: stubWindow,
        diffQueue,
        terminal,
        chatPersistence: persistence ?? undefined,
        currentChatId: chatId ?? undefined,
      };
    }, stubWindow);
    agentDeps['subagentManager'] = subagentManager;
    agent.updateDeps({ subagentManager });
  } catch {
    subagentManager = null;
  }

  // ── Compactor — auto-compact when the window fills ───────────────
  // Wire after the agent so the compactor can read its history; share
  // a closure over the mutable provider/model/apiKey refs so a failover
  // picks up automatically.
  type CompactorLike = {
    compact: (req: { reason: string }) => Promise<{
      beforeTokens: number;
      afterTokens: number;
      preservedTurns: number;
      durationMs: number;
      summary: string;
    }>;
    // `isCompacting` was declared here and the class has never had it — a
    // local type that promises a method is a TypeError waiting for whoever
    // reaches for it. The field it would read (`private compacting`) is real;
    // the accessor is not, and nothing needs one.
  };
  let compactor: CompactorLike | null = null;
  try {
    const compactorMod = await loadMain('agent/compactor.ts');
    const CompactorClass = compactorMod.Compactor as new (deps: unknown) => CompactorLike;
    compactor = new CompactorClass({
      agent,
      summariser: async () => {
        const p = providerRegistry.getProvider(providerId);
        if (!p || !apiKey) return null;
        return { provider: p, model, apiKey };
      },
      mainWindow: stubWindow,
      mode: () => modesMod.getMode(modeId),
      workspace,
      // Without this `forgetPrunedReads` returns early, so compaction clips
      // the file content the invariant stands on while the tracker goes on
      // saying the file was read — and the model then builds a SEARCH block
      // from memory. The desktop side fixed exactly that.
      fileStateTracker,
    });
    agentDeps['compactor'] = compactor;
    // Refresh deps so auto-compact path on the agent picks it up too.
    agent.updateDeps({ compactor });
  } catch {
    compactor = null;
  }

  /**
   * The end-of-turn check (turn-check.ts). Its notices reach the listeners as
   * `user-injected` events — the harness speaking — through the bridge's own
   * listener set, since the agent did not emit them.
   */
  const noticeListeners = new Set<(e: AgentEvent) => void>();
  const notice = (text: string): void => {
    for (const fn of noticeListeners) fn({ type: 'user-injected', text });
  };
  const autoFix = new AutoFixBudget();
  let turnAborted = false;
  agent.on((e) => {
    if (e.type === 'aborted') turnAborted = true;
  });
  const bridge: AgentBridge = {
    chatId,

    submit: async (text) => {
      // The user's own hooks, before anything else happens to this
      // message — a blocked prompt must not title a chat either.
      const verdict = await gateUserPrompt(hookManager, text);
      if (verdict.blocked) throw new Error(verdict.reason ?? BLOCKED_BY_HOOK);

      // First-turn auto-title — derive from the opening line so the
      // desktop's runner transcript has something readable.
      if (persistence && chatId) {
        try {
          const chat = persistence.getChat(chatId);
          if (chat && (chat.title === RUNNER_CHAT_TITLE || chat.messageCount === 0)) {
            const title = text
              .split(/\n/)[0]!
              .replace(/[`*_>#-]+/g, '')
              .trim()
              .slice(0, 64) || RUNNER_CHAT_TITLE;
            persistence.updateChat(chatId, { title });
          }
        } catch {
          /* title-gen failure is harmless */
        }
      }
      turnAborted = false;
      autoFix.noteDispatch('user');
      await agent.sendMessage(text);
      await checkAfterTurn();
    },
    abort: () => agent.abort(),
    on: (fn) => {
      const off = agent.on(fn);
      noticeListeners.add(fn);
      return () => {
        off();
        noticeListeners.delete(fn);
      };
    },
    agentDeps: () => agentDeps,
    spend: spendManager,

    shutdown: async () => {
      // First, because this IS the end signal and everything below it takes
      // the session apart. Awaited for the reason the shells below are:
      // `process.exit(0)` follows this call, and a detached hook is a hook
      // the exit kills.
      await fireSessionEnd(hookManager);
      try {
        agent.abort();
      } catch {
        /* nothing to clean up */
      }
      // The shells outlive the turn ON PURPOSE — a runner wants a dev server
      // to stay up between turns — which is exactly why this is the only
      // place that can end them. Measured: a process that started one and
      // called `process.exit(0)` left it serving its port three seconds
      // later; the same process stopping first left nothing.
      // `stopBackground` resolves `closed` only once the tree is really gone,
      // so awaiting it immediately before an exit is safe rather than hopeful.
      //
      // The MCP servers deliberately do NOT need this: an MCP stdio server's
      // lifetime is its stdin, so the child follows the parent down on exit.
      try {
        await terminal.stopAllBackground();
      } catch {
        /* best-effort — a shell that will not die is not a reason to hang */
      }
      // The third handle of the same kind: a spawned tsserver with piped
      // streams, plus any LSP client under it. Awaited for the same reason.
      await stopLsp(lsp);
      // The rules file watcher, which `setWorkspace` opened.
      architecture?.dispose();
      if (chatId) {
        try {
          writeLastChatId(opts.workspace, chatId);
        } catch {
          /* sidecar is best-effort */
        }
      }
      closeCliPersistence();
    },
  };

  // Below the bridge on purpose: the fix prompt is the harness speaking, not
  // the user, so it is sent after — and never instead of — the prompt gate
  // in `submit` (prompt-gate.test.ts reads the order).
  const checkAfterTurn = (): Promise<void> =>
    followTurnWithCheck({
      check: async () => {
        const root = workspace.getRoot();
        if (turnAborted || !root) return null;
        return checkCliTurn(root, agent.filesTouchedThisTurn(), (command, cwd, runOpts) => terminal.run(command, cwd, runOpts));
      },
      claim: () => autoFix.claim(),
      notice,
      sendFix: (prompt) => agent.sendMessage(wrapContext([prompt])),
    });

  return bridge;
}
