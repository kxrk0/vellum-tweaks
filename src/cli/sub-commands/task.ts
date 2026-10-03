/**
 * task — legacy single-shot `vellum --task <prompt>` execution path.
 *
 * Behaviour preserved verbatim from the pre-refactor bin/vellum-cli.mjs:
 *   1. Resolve API key (env var, then ~/.vellum/cli/secrets.json)
 *   2. Build a stripped AgentDeps (no MCP, no persistence — it HAS a
 *      language server and the project's architecture rules since
 *      2026-09-22, and this line went on saying otherwise)
 *   3. Wire stdin-free diff queue (auto-approve in agent mode, reject in ask)
 *   4. Wire child_process-backed terminal stub
 *   5. Stream AgentEvents to stdout (human-readable or JSON-lines)
 *   6. Exit 0 on `turn-end`, 1 on `error`
 */

import { loadMain } from '../bridge/main-modules';
import path from 'node:path';
import fs from 'node:fs';
import type { TaskOptions } from '../types';
import { createShellRunner } from '../bridge/shell-runner';
import { unattendedDiffDecision } from '../bridge/diff-handler';
import { gateUserPrompt, BLOCKED_BY_HOOK } from '../bridge/prompt-gate';
import { fireSessionStart, fireSessionEnd } from '../bridge/session-hooks';
import { createCliLsp, bindLsp, stopLsp } from '../bridge/cli-lsp';
import { createCliArchitecture } from '../bridge/cli-architecture';
import { cliTools } from '../bridge/cli-tools';
import { loadOrgGate, policyDocument } from '../bridge/org-policy';
import { installCliEgress } from '../bridge/egress';
import { startMcpWithin, MCP_START_BUDGET_MS } from '../bridge/mcp-start';
import { envVarFor } from '../bridge/provider-catalog';
import { readSecret, cliSecretStore } from '../bridge/secret-store';
import { noticeForEvent } from '../bridge/event-notices';
import { readPrefs } from '../bridge/prefs-store';
import { isReasoningEffort } from '@shared/reasoning-effort';
import { checkCliTurn, followTurnWithCheck } from '../bridge/turn-check';
import { AutoFixBudget } from '../../main/ipc/auto-fix-budget';
import { wrapContext } from '@shared/context-envelope';
import type { AgentEvent } from '../../main/agent/agent';

const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'create_directory',
  'delete_file',
  'delete_directory',
  'rename_file',
  'copy_file',
]);

function fatal(msg: string): never {
  process.stderr.write(`[vellum-cli] error: ${msg}\n`);
  process.exit(1);
}

export async function runTask(opts: TaskOptions): Promise<void> {
  if (!opts.task) fatal('--task is required');
  if (!opts.provider) fatal('--provider is required');
  if (!opts.model) fatal('--model is required');

  const provider = opts.provider;
  const modeId = opts.mode ?? 'ask';

  const envVar = envVarFor(provider);
  if (envVar === undefined) {
    fatal(
      `Unknown provider: ${provider}. Valid: anthropic openai google openrouter groq deepseek ollama`
    );
  }
  // readSecret, not process.env — this path read ONLY the environment, so a
  // key put on file by `vellum keys set` was written to somewhere `vellum
  // task` never looked. The eval harness drives this command.
  const apiKey = readSecret(provider);
  if (!apiKey) {
    fatal(`No key for ${provider}. Set ${envVar} in your shell, or run: vellum keys set ${provider} <key>`);
  }

  const providerRegistry = await loadMain('providers/registry.ts');
  const providerInstance = providerRegistry.getProvider(provider);
  if (!providerInstance) fatal(`Provider '${provider}' not found in registry`);

  const agentMod = await loadMain('agent/agent.ts');
  const { Agent } = agentMod;

  // The read-before-edit invariant needs somewhere to keep its snapshots, and
  // the gate reads `ctx.fileStateTracker && !hasBeenRead(...)` — so with no
  // tracker it does not fail, it does nothing. Both CLI paths shipped without
  // one, which made the whole invariant a no-op in the process `npm run eval`
  // drives.
  const trackerMod = await loadMain('agent/file-state-tracker.ts');
  const fileStateTracker = new trackerMod.FileStateTracker();

  // `redactSecrets` defaults to TRUE, and agent.ts guards the whole redaction
  // step behind `if (this.deps.privacy)` — so an absent manager does not turn
  // redaction off, it removes it. Every outbound prompt carried whatever the
  // model had read: `sk-…`, `AKIA…`, `ghp_…`, private keys, env values.
  // Settings load from the CLI home in the background; DEFAULTS apply until
  // they land, which is the safe direction to be wrong in.
  const privacyMod = await loadMain('privacy/privacy-manager.ts');
  const privacy = new privacyMod.PrivacyManager();
  await privacy.load().catch(() => {});

  // The machine's enterprise policy, loaded before anything it governs is
  // built. `main/index.ts` applies it to the permission engine and the
  // privacy manager at boot; neither is reached by filtering tools, because
  // `forcePermissionMode` LOCKS the engine and `forceLocalOnly` /
  // `forceRedactSecrets` / `disableTelemetry` are overrides the privacy
  // manager merges in `get()`. Null is a real value here: it is how a
  // withdrawn policy stops applying.
  const orgGate = await loadOrgGate();
  privacy.applyOrgPolicy(policyDocument(orgGate));

  // `shouldBlock` decides; `installEgressGate` is the only thing that asks
  // it, and `src/cli` named neither. Local-only redacted the prompt and
  // sent it to the cloud regardless. The workspace's committed
  // `allowedHosts` comes with it — a gate that ignores the project's own
  // allowlist breaks a setup that worked.
  await installCliEgress(privacy, opts.workspace);

  const modesMod = await loadMain('agent/modes.ts');
  const { getMode } = modesMod;
  const mode = getMode(modeId);
  if (!mode) fatal(`Unknown mode: ${modeId}`);

  const toolRegistry = await loadMain('tools/registry.ts');
  const { toolsForMode } = toolRegistry;

  const wsMod = await loadMain('workspace/service.ts');
  const { WorkspaceService } = wsMod;

  // A root that does not exist is a run that answers from nothing: the model
  // was handed an empty workspace, listed it, and reported a number for a
  // function it never read. Refuse up front, with the path, so the caller
  // learns it passed the wrong one — a bash-style /tmp on Windows, say.
  if (!fs.existsSync(opts.workspace) || !fs.statSync(opts.workspace).isDirectory()) {
    fatal(`Workspace is not a directory: ${opts.workspace}`);
  }
  const workspace = new WorkspaceService();
  workspace.setRoot(opts.workspace);

  // It said "Same exclusion as the REPL" and filtered ONE name of eleven,
  // so this path offered `take_screenshot` and `browser` on every request —
  // 540 tokens for two tools that cannot run here, one of which routes the
  // model into the other. `cli-tools.ts` is the list, once.
  //
  // `sessions: false` because this path opens no database, so the tool has
  // no control to answer with.
  const allTools = cliTools(toolsForMode(mode), { sessions: false });
  const tools =
    modeId === 'ask'
      ? allTools.filter((t: { definition: { name: string } }) => !WRITE_TOOLS.has(t.definition.name))
      : allTools;

  const diffQueue = {
    request: (payload: { id?: string }) =>
      Promise.resolve({
        id: payload.id ?? 'stub',
        decision: unattendedDiffDecision(modeId),
      }),
    resolve: () => {},
    pendingCount: () => 0,
  };

  // The same runner the REPL uses: background mode included, so a dev
  // server started here outlives the call instead of eating the timeout.
  const terminal = createShellRunner(opts.workspace);

  const jsonMode = Boolean(opts.json);

  // What this model charges, once, at the top of the stream.
  //
  // A token count is only comparable to another token count from the SAME
  // model: two tokenizers cut the same text differently and two price lists
  // value the result differently again. A harness measuring across models
  // needs money and seconds, and the honest source for the price is the
  // catalogue this run is already using — not a table the measurement script
  // keeps its own copy of.
  if (jsonMode) {
    const meta = (providerInstance.models ?? []).find(
      (m: { id: string }) => m.id === opts.model
    ) as { inputCostPerMTok?: number; outputCostPerMTok?: number; cacheHitDiscount?: number } | undefined;
    process.stdout.write(
      JSON.stringify({
        type: 'model-pricing',
        model: opts.model,
        inputCostPerMTok: meta?.inputCostPerMTok ?? null,
        outputCostPerMTok: meta?.outputCostPerMTok ?? null,
        // What a cache read costs relative to a miss; without it a caller
        // pricing the run bills every cached token at full rate.
        cacheHitDiscount: meta?.cacheHitDiscount ?? null,
      }) + '\n'
    );
  }

  // A child agent's events go to the NDJSON stream under its id, so a
  // caller reading `--json` sees the delegated work as well as the parent's.
  const stubWindow = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (!jsonMode) return;
        const p = payload as { subagentId?: string; event?: unknown };
        if (p && typeof p === 'object' && p.subagentId && p.event) {
          process.stdout.write(JSON.stringify({ type: 'subagent-event', channel, ...p }) + '\n');
        }
      },
    },
  };

  // `AgentDeps.claudemd` is the only thing that puts the CLAUDE.md / AGENTS.md
  // cascade in the system prompt. Without it the CLI ran with none of the
  // project's own instructions — while the welcome card printed
  // `loaded: CLAUDE.md (48KB)` from a bare statSync, and `/init` scaffolded an
  // AGENTS.md whose text says Code reads it on every turn.
  // One shot, so it loads and never watches.
  const claudemdMod = await loadMain('agent/claudemd-loader.ts');
  const claudemd = new claudemdMod.ClaudeMdLoader(stubWindow);
  // Read below, after the hook manager: a load is what announces
  // InstructionsLoaded, and nothing between here and there reads it.

  // `vellum init` scaffolds `.vellum/rules/` with a README that opens "Path-
  // scoped rules the agent picks up via the system prompt." Nothing in the CLI
  // constructed a loader, so nothing picked them up. `setWorkspace` does the
  // load and starts the watcher.
  const rulesMod = await loadMain('rules/loader.ts');
  const rules = new rulesMod.RulesLoader(stubWindow);
  rules.setWorkspace(workspace.getRoot());

  // The user's own veto.
  //
  // `agent.ts` awaits `this.deps.hooks?.fire('PreToolUse', …)` and returns the
  // call blocked when a hook says so, so an absent manager is not "no hooks
  // configured" — it is a configured hook that never fires. `vellum chat` has
  // built one all along; this path, the unattended one, had none. Nothing
  // argues against it the way a git probe's 804ms did: the constructor is a
  // path join and `load()` is one small JSON read that fails soft to [].
  //
  // Bound to the workspace, because that is the cwd a hook's command inherits.
  let hooks: {
    load: () => Promise<void>;
    setWorkspace: (r: string | null) => void;
    /** Narrowed to what a caller READS. `Promise<unknown>` meant TypeScript
     *  checked no verdict at all — the hand-mirror fault `bridge-shapes.test.ts`
     *  exists for — so a hook's `block` could be dropped and still compile. */
    fire: (
      event: string,
      payload: Record<string, unknown>
    ) => Promise<{ outcome?: string; reason?: string } | null>;
  } | null = null;
  try {
    const hookMod = await loadMain('hooks/manager.ts');
    hooks = new hookMod.HookManager(stubWindow);
    hooks?.setWorkspace(workspace.getRoot());
    await hooks?.load();
  } catch {
    hooks = null;
  }

  // InstructionsLoaded, then the cascade itself. One shot, so it loads
  // and never watches.
  claudemd.setHooks(hooks);
  await claudemd.load(workspace.getRoot()).catch(() => {});

  // The brake, and the thing it reads.
  //
  // `agent.ts` guards the check with `if (this.deps.spendManager)`, so an
  // absent manager is not "no limit configured" — it is no limit ENFORCED,
  // the same shape the file-state tracker and the privacy manager had here.
  // `vellum chat` has built one all along; this path, the one a user scripts
  // and `npm run eval` drives in a loop, had none. A daily budget held in the
  // session someone was sitting in front of and nowhere else.
  //
  // Both or neither: `SpendManager` reads the audit log for its usage
  // rollups, so a manager wired without one sees no spend and never blocks,
  // which looks like a limit and is not. Best-effort on both counts — a
  // missing log is a run with no ceiling, which is what shipped, not a run
  // that refuses to start.
  let auditLog: { record: (r: unknown) => Promise<unknown> } | null = null;
  try {
    const auditMod = await loadMain('privacy/llm-audit-log.ts');
    auditLog = new auditMod.LLMAuditLog();
  } catch {
    auditLog = null;
  }

  let spendManager: { assertNotBlocked: () => Promise<void>; load?: () => Promise<void> } | null =
    null;
  if (auditLog) {
    try {
      const spendMod = await loadMain('spend/spend-manager.ts');
      spendManager = new spendMod.SpendManager(auditLog);
      await spendManager?.load?.();
    } catch {
      spendManager = null;
    }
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
    // AWAITED, for the reason `warmChurn` is: the first turn is the only
    // turn, and a graph that arrives after it has arrived for nobody.
    if (root) await store.build(root);
    graphStore = store;
  } catch {
    graphStore = null;
  }

  // Where regressions cluster.
  //
  // `churn` is one of the repo-wide ORIENTATION signals, and
  // `buildVolatileContext` drops them the moment a working set exists — so
  // they earn their tokens on the FIRST turn and then stop. On this path the
  // first turn is the only turn, which is why the section is warmed rather
  // than read cold: `churnSummary` answers `[]` until a background refresh
  // lands, and here there is no later turn for it to land before. An empty
  // section reads as "this repository has no churn", not "nobody asked yet".
  //
  // Measured on this repository: 164ms for 8 lines, an order below the 804ms
  // that kept the git connection probe off this path.
  let churnLines: string[] = [];
  try {
    const gitMod = await loadMain('git/service.ts');
    const gitService = new gitMod.GitService();
    const root = workspace.getRoot();
    if (root) churnLines = await gitService.warmChurn(root);
  } catch {
    churnLines = [];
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

  // The notes the user saved about this project.
  //
  // `agent.ts` reads `if (this.deps.memory && !this.memoryDigest)` once a
  // session and puts the digest in the CACHEABLE half of the system prompt —
  // so an absent store is not "no memories saved", it is every note the user
  // wrote invisible. `vellum chat` has built one all along and lists them
  // through `/list-memory`; this path had none, so a note saved in the REPL
  // was gone the moment a script ran in the same folder.
  //
  // `setWorkspace` is not decoration: `memoryDir()` hashes the root into the
  // path, so an unbound store reads `projects/no-workspace/memory` — a
  // second, empty store that looks exactly like having no notes.
  //
  // One `readFile` of a capped `MEMORY.md`, once per session.
  let memory: { setWorkspace: (r: string | null) => void } | null = null;
  try {
    const memMod = await loadMain('memory/store.ts');
    memory = new memMod.MemoryStore(stubWindow);
    memory?.setWorkspace(workspace.getRoot());
  } catch {
    memory = null;
  }

  // The servers this CLI's own `vellum mcp add` writes.
  //
  // `agent.ts` builds the model's tool list as
  // `[...deps.tools, ...mcpTools, ...activeSkillTools()]`, where `mcpTools` is
  // `this.deps.mcp ? this.deps.mcp.listTools().map(…) : []` — so an absent
  // manager is not "no servers configured", it is every configured server
  // silently missing. MCP is also the one place the tool list can still grow,
  // which makes it the one place a user has ADDED something deliberately and
  // then not been given it.
  //
  // AWAITED and BOUNDED, unlike the REPL's `void startAll()` — the reasoning
  // and the measurements are in `bridge/mcp-start.ts`, which is where a wait
  // with one caller and no test belongs.
  let mcp: {
    loadConfig: (root?: string | null) => Promise<void>;
    startAll: () => Promise<void>;
    stopAll: () => Promise<void>;
    listTools: () => unknown[];
  } | null = null;
  try {
    const mcpMod = await loadMain('mcp/manager.ts');
    mcp = new mcpMod.MCPManager(stubWindow);
    await mcp?.loadConfig(workspace.getRoot());
    const started = await startMcpWithin(mcp!);
    // A run that proceeds with tools the user configured and did not get says
    // so. Silence here reads as "that server has no tools", which is the one
    // thing it does not mean.
    if (started === 'budget' && !jsonMode) {
      process.stderr.write(
        `[vellum-cli] mcp: still starting after ${MCP_START_BUDGET_MS}ms — ` +
          'continuing without those tools\n'
      );
    }
  } catch {
    mcp = null;
  }

  // The seatbelt, and only the seatbelt.
  //
  // `PermissionEngine` runs a danger gate before anything else and its
  // default mode is already `bypass-permissions`, so one built with no rules
  // store changes nothing except that a catastrophe-class shell line stops
  // here. The gate fires even in bypass on the engine’s own stated grounds:
  // the user opted out of routine prompts, not out of a seatbelt.
  //
  // This path is UNATTENDED, so the `ask` it returns has exactly one honest
  // answer — the refusal `agent.ts` gives when no approval surface exists.
  // `vellum chat` is deliberately left without one: an interactive user
  // types `rm -rf build`, this gate catches it, and a refusal with no way to
  // say yes would remove a capability they have today.
  const permMod = await loadMain('permissions/permission-engine.ts');
  const permissionEngine = new permMod.PermissionEngine();
  // The forced half of the same policy. `main/index.ts` applies it to both
  // of these at boot; neither is reached by filtering tools, because
  // `forcePermissionMode` locks the engine and `forceLocalOnly` /
  // `forceRedactSecrets` / `disableTelemetry` are overrides the privacy
  // manager merges in `get()`. Null is a real value here: it is how a
  // withdrawn policy stops applying.
  permissionEngine.applyOrgPolicy(policyDocument(orgGate));

  // `read_file`'s outline on a cut file and `replace_in_file`'s pre-flight
  // diagnostics both read `ctx.lsp`, and this path is the sharper case of the
  // two: it is one-shot, so an error an edit introduces is never looked at
  // again by anybody. Bound in the background — a tsserver boot must not sit
  // in front of a run that may never open a file.
  const lsp = await createCliLsp();
  void bindLsp(lsp, workspace.getRoot());

  // The project's own layering rules, which this path could not see either.
  const architecture = await createCliArchitecture(workspace, graphStore, stubWindow);
  architecture?.setWorkspace(workspace.getRoot());

  // `--effort` for this run, else the REPL's saved `/effort`.
  const savedEffort = readPrefs().reasoningEffort;
  const effort = opts.effort ?? (isReasoningEffort(savedEffort) ? savedEffort : undefined);
  const agentDeps = {
    effort: () => effort,
    fileStateTracker,
    privacy,
    ...(lsp ? { lsp } : {}),
    ...(architecture ? { architectureValidator: architecture.validator } : {}),
    claudemd,
    rules,
    provider: providerInstance,
    apiKey,
    model: opts.model,
    mode,
    tools,
    workspace,
    mainWindow: stubWindow,
    diffQueue,
    terminal,
    // The turn that starts a dev server is not the turn that screenshots it.
    // `createShellRunner` already sniffs the URLs — the REPL passes exactly
    // this — and without it a one-shot run read its own address once, in the
    // `background: "start"` result, with no "Running dev servers" in the
    // prompt afterwards and nothing for `take_screenshot`'s loopback refusal
    // to name as the way back to it.
    devServers: () => terminal.getDevServers(),
    // `replace_in_file` gates its fast-model RE-ANCHOR repair on this, so
    // without it a stale SEARCH fails here where the desktop repairs it — on
    // the tool this archive shows failing most often, and on the path
    // `npm run eval` measures.
    secrets: cliSecretStore(),
    permissionEngine,
    ...(hooks ? { hooks } : {}),
    ...(auditLog ? { auditLog } : {}),
    ...(spendManager ? { spendManager } : {}),
    ...(mcp ? { mcp } : {}),
    ...(memory ? { memory } : {}),
    ...(toolOutputStore ? { toolOutputStore } : {}),
    ...(churnLines.length ? { churn: () => churnLines } : {}),
    ...(graphStore
      ? { dependencyGraph: graphStore, coreFiles: () => graphStore!.coreFiles() }
      : {}),
    ...(toolMetrics
      ? {
          toolMetrics,
          toolHints: (model?: string) => toolMetrics!.hints(workspace.getRoot(), model),
        }
      : {}),
  };

  // A forbidden provider or model is refused HERE rather than by filtering
  // tools, because this command has already picked one.
  const modelBlocked = orgGate.refuseModel(provider, opts.model);
  if (modelBlocked) {
    process.stderr.write(`${modelBlocked}\n`);
    process.exitCode = 1;
    return;
  }
  if (orgGate.policy) (agentDeps as Record<string, unknown>)['orgPolicy'] = orgGate.policy;

  const agent = new Agent(agentDeps);

  // Without this, `new_task` answered "not available in the current mode" on
  // the one path the evals drive, and delegate-survey passed only because the
  // model gave up on delegating and read the files itself.
  const subMod = await loadMain('agent/subagent-manager.ts');
  const subagentManager = new subMod.SubagentManager(() => agentDeps, stubWindow);
  agent.updateDeps({ subagentManager });

  // Compaction is not a nicety; it is how a run survives its own transcript.
  // `agent.ts` reaches for it twice an iteration through optional chaining —
  // `compactor?.maybePrunePass?.()` and `compactor?.shouldAutoCompact()` — so
  // an absent one is silence rather than an error: no tier-1 prune of stale
  // tool bodies, no auto-compact at 75%, and a long task fills the window
  // until the provider refuses the request. The REPL wires one; this path,
  // which is what a user scripts and what `npm run eval` drives, did not.
  //
  // Assigned into `agentDeps` as well as onto the agent, because the subagent
  // manager closes over that object: a child dispatched by `new_task` reads
  // the same deps and would otherwise be the one that cannot compact.
  try {
    const compactorMod = await loadMain('agent/compactor.ts');
    const compactor = new compactorMod.Compactor({
      agent,
      // One shot: the provider, model and key are fixed for the whole run.
      summariser: async () => ({ provider: providerInstance, model: opts.model, apiKey }),
      mainWindow: stubWindow,
      mode: () => mode,
      workspace,
      // Without it `forgetPrunedReads` returns early, so compaction clips the
      // file content the read-before-edit invariant stands on while the
      // tracker goes on saying the file was read.
      fileStateTracker,
    });
    (agentDeps as Record<string, unknown>)['compactor'] = compactor;
    agent.updateDeps({ compactor });
  } catch {
    /* unreachable compactor — the run proceeds without one, as it always did */
  }

  // Skills, for the same reason. The REPL loads them; this path did not, so a
  // single-shot run — which is also what the evals drive — had no
  // "## Available skills" in its prompt and a `run_skill` call that could not
  // resolve. A procedure the user installed and the agent cannot see is not a
  // procedure. Failure is non-fatal: no skills is a valid state.
  try {
    const skillMod = await loadMain('skills/loader.ts');
    const skillLoader = new skillMod.SkillLoader(stubWindow);
    skillLoader.setWorkspace(workspace.getRoot());
    await skillLoader.loadAll();
    agent.updateDeps({ skillLoader: () => skillLoader });
  } catch {
    /* no skills reachable — the agent runs without them */
  }

  let fullText = '';
  let errorMessage: string | null = null;

  // Annotated against the REAL union rather than a hand-written shape of
  // the fields this switch happens to read. The local literal had already
  // drifted — no `id`, no `providerName`, no `model` — which is the same
  // silent mirror drift `bridge-shapes.test.ts` exists for one layer over.
  const report = (event: AgentEvent): void => {
    if (jsonMode) {
      process.stdout.write(JSON.stringify(event) + '\n');
      return;
    }
    switch (event.type) {
      case 'text-delta':
        if (event.text) {
          process.stdout.write(event.text);
          fullText += event.text;
        }
        break;
      case 'thinking-delta':
        if (event.text) process.stderr.write('\x1b[2m' + event.text + '\x1b[0m');
        break;
      case 'tool-execute-start':
        process.stderr.write(`\n[tool: ${event.name}]\n`);
        break;
      case 'tool-execute-end':
        if (event.isError && event.result) {
          process.stderr.write(`[tool error: ${event.result.slice(0, 120)}]\n`);
        }
        break;
      case 'failover':
      case 'context-compacted':
      case 'user-injected': {
        // stdout is the ANSWER; the harness narrates on stderr, where the
        // tool lines and errors already go. `failover` cannot fire on this
        // path today — no failover dep is passed — and is named anyway, so
        // wiring one later does not resurrect the silence.
        const notice = noticeForEvent(event);
        if (notice) process.stderr.write(`\n${notice.text}\n`);
        break;
      }
      case 'error':
        errorMessage = event.message ?? 'unknown';
        process.stderr.write(`\n[agent error] ${errorMessage}\n`);
        break;
    }
  };
  agent.on(report);

  // The user's own hooks get the prompt before the agent does, exactly as
  // they do in the window. A refusal here is not a failed run but a
  // refused one, so it exits 1 with the hook's reason and no turn starts.
  const verdict = await gateUserPrompt(hooks, opts.task);
  if (verdict.blocked) {
    process.stderr.write(`${verdict.reason ?? BLOCKED_BY_HOOK}\n`);
    process.exitCode = 1;
    return;
  }

  // AFTER the prompt gate, which is where the window puts it: `ipc/chat.ts`
  // checks the block and only then calls `ensureAgent()`, so a refused
  // prompt starts no session. Placed before it, this left a `SessionStart`
  // with no `SessionEnd` on that path — the early return above skips the
  // `finally` below — and a hook reading the two as a pair cannot recover
  // from a half of one.
  await fireSessionStart(hooks);

  /** One turn to its FINAL end; answers how it ended. */
  const runTurn = (text: string): Promise<'done' | 'error' | 'aborted'> => new Promise((resolve, reject) => {
    const off = agent.on((event: { type: string; final?: boolean }) => {
      // `turn-end` fires after EVERY loop iteration, not just the last one —
      // agent.ts emits it with `final: false` when the stop reason was
      // tool_use and runLoop is about to continue. Resolving on the first one
      // meant this command exited after the model's opening tool call, every
      // time: it read a file, the process called process.exit() mid-loop, and
      // whatever partial text existed got reported as the answer. The eval
      // harness drives this path, so nothing it measured was a finished run.
      //
      // The abrupt exit was also tearing the loop down under libuv, which
      // aborted with "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)"
      // instead of exiting 1.
      if (event.type === 'turn-end' && event.final === false) return;
      if (event.type === 'turn-end' || event.type === 'error' || event.type === 'aborted') {
        off();
        resolve(event.type === 'turn-end' ? 'done' : event.type);
      }
    });

    agent.sendMessage(text).catch((err: Error) => {
      off();
      reject(err);
    });
  });

  try {
    const ended = await runTurn(opts.task);
    // The REPL's end-of-turn check (bridge/turn-check.ts), on the path every
    // script, CI job and eval run goes through — which is why the eval never
    // saw the fix loop at all. A turn that errored or was stopped is not one
    // the check can speak for.
    if (ended === 'done') {
      const autoFix = new AutoFixBudget();
      await followTurnWithCheck({
        check: () => {
          const root = workspace.getRoot();
          return root ? checkCliTurn(root, agent.filesTouchedThisTurn(), (command, cwd, runOpts) => terminal.run(command, cwd, runOpts)) : Promise.resolve(null);
        },
        claim: () => autoFix.claim(),
        notice: (text) => report({ type: 'user-injected', text }),
        sendFix: async (prompt) => {
          await runTurn(wrapContext([prompt]));
        },
      });
    }
  } finally {
    // Ends however the turn went — a failed run is still a session that
    // happened, and a hook cleaning up after itself must not be skipped
    // exactly when something went wrong.
    await fireSessionEnd(hooks);
    // The one long-lived handle this path really does hold. A background
    // session is a spawned child with two piped streams, none of them
    // unref'd, so a run that started one could not exit whatever its exit
    // code said — and `execute_command` reaches background mode two ways:
    // the model asking for it, and a foreground command that printed a local
    // URL and was still up two seconds later, which detaches on its own. A
    // headless command owns the processes it started, so they go with it.
    await terminal.stopAllBackground();
    // The second handle of exactly that kind. A stdio MCP server is a
    // spawned child with piped streams, so a run that started one could
    // not exit either — measured at 20s and still standing, against 1s
    // once its servers were closed.
    await mcp?.stopAll().catch(() => {});
    // The third of exactly that kind: a spawned tsserver with piped streams,
    // plus any LSP client under it.
    await stopLsp(lsp);
    // The rules file watcher, which `setWorkspace` opened.
    architecture?.dispose();
    // The debounce is unref'd, so a run that ends promptly writes
    // nothing at all — measured: ten recorded calls, no file. A
    // recorder that never persists is worse than none, because the
    // hints it feeds would never accumulate and nobody would know why.
    toolMetrics?.flush();
  }

  if (!jsonMode && fullText && !fullText.endsWith('\n')) {
    process.stdout.write('\n');
  }

  // exitCode, not process.exit(). On the error path something under the
  // agent — the provider's HTTP client closing its socket, by the timing — is
  // still shutting down when the turn reports, and process.exit() tore libuv
  // down underneath it:
  //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), src\winsync.c
  // which aborted the process into exit 127 where the contract says 1. Every
  // failed run told whatever read the code (the eval harness does) the wrong
  // thing. Measured: deferring exit by a tick did nothing, awaiting the agent
  // did nothing, a 3s sleep removed it — so the handle is real and short-lived.
  // Letting the loop drain is the fix that does not guess at the duration, and
  // both paths settle in ~2s. It stands on the loop having nothing left to
  // hold, which is a claim about every handle this path opens: the one that
  // broke it was a background shell, stopped above.
  process.exitCode = errorMessage ? 1 : 0;
}
