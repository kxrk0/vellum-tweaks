import type { ReasoningEffort } from '@shared/reasoning-effort';
import { isMcpToolName, resolveMcpTool, mcpToolLabel, mcpToolName } from '../tools/mcp-bridge';
import { allowedByPolicy, allowedMcpByPolicy, policyRefusal } from './org-tools';
import type { OrgToolPolicy } from './org-tools';
import { agentShellDialect } from '../terminal/manager';
import type {
  ContentBlock,
  Message,
  Provider,
  StreamChunk,
  ToolDefinition
} from '../providers/types';
import type { Tool, ToolContext, ToolResult, TerminalRunner, ToolErrorKind } from '../tools/types';
import type { ModeConfig } from './modes';
import type { WorkspaceService } from '../workspace/service';
import type { BrowserWindow } from 'electron';
import type { DiffApprovalQueue } from '../diff/queue';
import type { Compactor } from './compactor';
import type { ClaudeMdLoader } from './claudemd-loader';
import type { RulesLoader } from '../rules/loader';
import type { MemoryStore } from '../memory/store';
import type { ProviderId } from '@shared/types';
import { touchedPathsFromInput, repoRelative } from './touched-paths';
import { profileForModel, familyForModel } from '../providers/model-profile';
import { loadAgentDefs } from './agent-defs';
import { mcpCapabilityFor, mcpFlagsFor, modeAllowsMcp, mcpModeRefusal } from './mcp-turn-tools';
import { hashParts, describePrefixChange, type PartHashes } from './prompts/prefix-watch';
import { providerErrorShape } from './provider-error-shape';
import { classifyProviderError, formatProviderError } from './provider-error';
import { isProviderErrorKind, type ProviderErrorKind } from '@shared/types';
import type { SkillLoader } from '../skills/loader';
import { buildWorkingSet } from './working-set';
import { readBrainForTurn } from '../brain/read-for-turn';
import { refreshTouched } from '../brain/refresh-touched';
import { buildRecap, buildPlanNudge, goalFromHistory, RECAP_EVERY } from './turn-recap';
import { instrumentationLines, buildInstrumentationNudge, type LeftInstrumentation } from './debug-mode';
import { buildSkillTool } from '../skills/skill-tools';
import { buildCheckReport, filesForSkill, MAX_SKILL_CHECK_ROUNDS } from './skill-checks';
import { parsePlanSteps, openSteps, type PlanStep } from '../tools/plan-tool';
import { StreamTiming, describeShape, looksBuffered } from './stream-timing';
import { RunawayDetector } from './runaway-stream';
import { logger } from '../core/logger';
import { skillsVisibleIn } from './prune';
import { buildCodeSearch } from '../index/code-search';
import { faultShapeOf } from '../telemetry/tool-metrics';
import { buildSystemPrompt, buildVolatileContext } from './prompts/system';
import { appendSteeringInput, steeringDisplayText, type SteeringInput } from './steering';
import { partitionToolBatches } from './tool-batching';
import { repairToolFrames, INTERRUPTED_RESULT } from './history-repair';
import { isGatedTool, gatingSkill, gateRefusal } from './skill-gate';
import { buildFileMap } from './prompts/file-map';
import { contextWindowFor } from './context-window';
import type { HookManager } from '../hooks/manager';
import type { GitService } from '../git/service';
import type { LspHost } from '../lsp/lsp-host';
import type { ChatPersistence } from '../persistence/chat-store';
import type { EmbeddingProvider } from '../index/embedders/types';
import type { VectorStore } from '../index/vector-store';
import type { SecretStore } from '../secrets';
import type { SubagentManager } from './subagent-manager';
import type { MCPManager } from '../mcp/manager';
import type { FileStateTracker } from './file-state-tracker';
import type { DNAScanner } from '../dna/scanner';
import type { SnapshotStore } from '../snapshots/store';
import type { DependencyGraphStore } from '../dependency-graph/store';
import type { ArchitectureValidator } from '../architecture/validator';
import type { RailBrowserBridge } from '../browser/rail-browser';
import type { PermissionEngine } from '../permissions/permission-engine';
import type { ToolApprovalQueue } from '../permissions/tool-approval-queue';
import type { ToolCapabilityClass } from '@shared/types';
import type { ToolCapability } from './modes';
import { extractFirstArg } from '../permissions/tool-arg-extractor';
import { frameUntrustedResult, untrustedSourceOf } from '../permissions/untrusted-sources';
import { TOOL_ALIASES, suggestToolName } from './tool-aliases';
import { getTool as registryGetTool, getAllTools } from '../tools/registry';
import { isToolParallelSafe, isToolIdempotent } from '../tools/tool-traits';
import { truncateToolOutput } from '../tools/trim-output';
import type { ToolOutputStore } from '../tools/output-store';
import { validateToolInput, repairNearMissFields } from '../tools/validate-input';
import { isTransientToolError } from '../tools/transient-error';
import { streamWithRetry, MidStreamError, isRetryableProviderError, isBillingProviderError } from '../providers/retry';
import { salvageCompletionLeak, unwrapClosingToolArgs } from './completion-leak';
import type { RepairKind } from '../telemetry/model-habits';
import { stripToolArgLeak } from './tool-arg-leak';
import { trailingTemplateTokens, stripTemplateTokens } from './template-token';
import { extractTextualToolCalls } from './textual-tool-call';
import { TRUNCATED_ARGS_KEY } from '../providers/json-repair';
import { LLMAuditLog } from '../privacy/llm-audit-log';
import type { PrivacyManager } from '../privacy/privacy-manager';
import type { SpendManager } from '../spend/spend-manager';
import { SpendLimitError } from '../spend/spend-manager';

/**
 * Agent — single-session controller.
 *
 *   user message
 *      ↓
 *   buildMessages → provider.stream
 *      ↓
 *   stream chunks → emit to listener (UI bridge)
 *      ↓
 *   on stop_reason 'tool_use' → execute tools → push tool_result → recurse
 *   on stop_reason 'end_turn' → finalise turn, idle until next user input
 *
 * The state machine is intentionally loose — VSCode webview message
 * passing already handles UI state — what matters here is making the
 * message history grow correctly and emitting events the UI can render.
 */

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
  | {
      type: 'tool-execute-start';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool-execute-end';
      id: string;
      name: string;
      result: string;
      isError: boolean;
      /** Why isError is set: the tool's own failure, a refusal the harness
       *  made on purpose, or a command that ran and returned non-zero. */
      errorKind?: import('../tools/types').ToolErrorKind;
      /** Structured render payload — UI-only side-channel, never provider-bound. */
      display?: import('@shared/types').ToolDisplay;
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

export interface AgentDeps {
  provider: Provider;
  apiKey: string;
  model: string;
  mode: ModeConfig;
  /** Tools that are active for this mode. */
  tools: Tool[];
  /** Enterprise policy, when one is loaded. Absent means no policy — the
   *  CLI builds none. Two of its fields are enforced here and nowhere
   *  else: a tool it disables is neither offered nor executed. */
  orgPolicy?: OrgToolPolicy;
  workspace: WorkspaceService;
  mainWindow: BrowserWindow | null;
  /** Queue that pauses destructive tool calls for user diff approval. */
  diffQueue: DiffApprovalQueue;
  /** PTY terminal manager — routes execute_command through the live pane. */
  terminal: TerminalRunner;
  /** Live read of the Anthropic 1M-context opt-in. A thunk (not a value) so a
   *  mid-session toggle takes effect on the next turn without rebuilding the
   *  agent. Drives both the beta header and the effective context window. */
  anthropic1M?: () => boolean;
  /** `/effort` — read per request, so a change applies to the next turn.
   *  Undefined leaves the provider on its own default. */
  effort?: () => ReasoningEffort | undefined;
  /** Local dev-server URLs sniffed from terminal output — the design loop's
   *  "where does the app live" answer. A thunk; refreshed every turn. */
  devServers?: () => string[];
  /** The live preview the user has open (URL + captured console errors) — lets
   *  the agent act on what's on screen. A thunk; refreshed every turn. */
  activePreview?: () => { url: string | null; errors: string[] };
  /** High-churn files from git history ("path (N changes)") — defect-density
   *  risk context for the system prompt. A thunk; cached upstream. */
  churn?: () => string[];
  /** Where the repository stands with its remote, and what would block a push.
   *  Cached in main and read synchronously — see GitConnectionService.snapshot. */
  gitConnection?: () => {
    branch: string | null;
    upstream: string | null;
    ahead: number;
    behind: number;
    remotes: string[];
    login: string | null;
    gap: string | null;
  } | undefined;
  /** Most-imported files ("path ← N importers") from the dependency graph —
   *  the repo's structural centre for the system prompt. A thunk. */
  coreFiles?: () => string[];
  /** Context compactor — optional; absent until chat handler wires it up. */
  compactor?: Compactor;
  /** CLAUDE.md cascade loader — optional; absent when no workspace is open. */
  claudemd?: ClaudeMdLoader;
  /** Path-scoped rules engine — optional; absent until wired in chat handler. */
  rules?: RulesLoader;
  /** Memory store — optional; absent until wired in chat handler. */
  memory?: MemoryStore;
  /** Hook manager — optional; absent until wired in chat handler. */
  hooks?: HookManager;
  /** Managed store for tool output that overflows the context budget. When
   *  absent the loop falls back to trimming without saving. */
  toolOutputStore?: ToolOutputStore;
  /** Skill catalogue — backs `run_skill` and the prompt's skill listing.
   *  A getter: the loader boots well after the chat handlers register. */
  skillLoader?: () => SkillLoader | undefined;
  /** Git service — optional; absent when no workspace is open. */
  git?: GitService;
  /** Language-intelligence facade — routes by extension to tsserver or
   *  any registered standard-LSP server (Pyright / gopls / rust-analyzer / …).
   *  Optional; absent when no server is reachable. */
  lsp?: LspHost;
  /** SQLite-backed chat persistence — optional; absent when not wired in. */
  chatPersistence?: ChatPersistence;
  /** Active chat id — required when chatPersistence is set. */
  currentChatId?: string;
  /** The other sessions, for the `sessions` tool (desktop only). */
  sessions?: import('../tools/types').SessionControl;
  /** Embedding provider for semantic_search / find_similar_code tools. */
  indexEmbedder?: EmbeddingProvider;
  /** Vector store for semantic_search / find_similar_code tools. */
  vectorStore?: VectorStore;
  /** Why this workspace's index is empty or stale, when the host knows —
   *  read per call, so a failure the user has since fixed stops being
   *  reported. `search_code` hands it to the model in place of advice that
   *  cannot work. */
  indexFailure?: () => string | null;
  /** Secret store — forwarded to tools that need generic key access (e.g. web_search). */
  secrets?: SecretStore;
  /** Subagent manager — present only when multitask mode is active. */
  subagentManager?: SubagentManager;
  /** MCP manager — exposes tools from connected MCP servers. */
  mcp?: MCPManager;
  /** File-state tracker — records read/write snapshots per session. */
  fileStateTracker?: FileStateTracker;
  /** DNA scanner — detects project conventions; persists to .vellum/dna.json. */
  dnaScanner?: DNAScanner;
  /** Snapshot store — captures per-turn workspace state for temporal rewind. */
  snapshotStore?: SnapshotStore;
  /** Dependency graph store — import-based codebase map (Phase 23A). */
  dependencyGraph?: DependencyGraphStore;
  /** Tool reliability recorder — feeds workspace-adaptive prompt hints. */
  toolMetrics?: {
    record(
      workspaceRoot: string | null,
      tool: string,
      durationMs: number,
      isError: boolean,
      outputChars?: number,
      model?: string,
      isFault?: boolean
    ): void;
    /** What it failed WITH. Optional: the CLI builds a thinner store. */
    recordFault?(workspaceRoot: string | null, tool: string, text: string): void;
    /** One model response, and each repair the harness made to it
     *  (telemetry/model-habits.ts). */
    recordTurn?(model: string): void;
    recordRepair?(model: string, kind: RepairKind): void;
  };
  /** Adaptive per-workspace tool hints, injected into the system prompt. */
  /** @param model the model about to read them — its own record outranks the pooled one. */
  toolHints?: (model?: string) => string[];
  /** Architecture validator — evaluates files against .vellum/architecture.yaml rules. */
  architectureValidator?: ArchitectureValidator;
  /** Agent browser — hidden window for selector-based DOM control (Phase 28B). */
  railBrowser?: RailBrowserBridge;
  /** Permission engine — governs auto-approval vs. ask vs. deny for each tool call. */
  permissionEngine?: PermissionEngine;
  /** Tool-approval queue — gates non-edit tool calls in 'ask' / 'accept-edits' modes. */
  toolApprovalQueue?: ToolApprovalQueue;
  /** LLM audit log — records metadata of every outbound request for the privacy inspector. */
  auditLog?: LLMAuditLog;
  /** Spend manager — enforces daily/monthly token budget caps. */
  spendManager?: SpendManager;
  /** Privacy manager — redacts secrets/PII/paths from outbound requests. */
  privacy?: PrivacyManager;
  /** Provider failover — resolves the configured fallback provider+model+key
   *  at failure time (returns null when unconfigured, unresolvable, or the
   *  same as the current handle). Consulted once per run when a turn dies on
   *  a transient pre-stream error after every retry. */
  failover?: () => Promise<{ provider: Provider; apiKey: string; model: string } | null>;
}

/** Trail entries kept — the working set shows fewer, this bounds the memory. */
const TRAIL_CAP = 40;

/**
 * Auto-continue rounds when a turn is cut off at the output-length limit.
 *
 * The budget is spent on continues that go NOWHERE. A continuation that
 * produces text is the mechanism working — the answer is arriving in pieces —
 * so it refunds the round it cost (`maxTokensContinues` resets in singleTurn
 * when a segment carries text). Measured on Gemini 3.x through Google's
 * OpenAI-compatible endpoint, which ends every stream with no finish_reason
 * after 5–150 characters: a page-long answer needs a dozen segments, and a
 * flat budget of three left it cut off with nothing said (log, 2026-09-14).
 *
 * `MAX_SEGMENTS` is the real ceiling: a model can be handed the thread back
 * this many times in one turn however well it is going, so a provider that
 * dribbles forever still terminates.
 */
const MAX_TRUNCATION_CONTINUES = 3;
const MAX_SEGMENTS = 24;
/** Consecutive auto-compact failures before the loop stops trying. */
const MAX_AUTO_COMPACT_FAILURES = 2;

/**
 * Cross-vendor tool-name aliases. Some hosted models (GPT-OSS, Llama
 * variants on OpenRouter, Gemini) emit tool calls using the canonical
 * names from whatever framework they were trained against, regardless of
 * what we advertise in our tool list. Rather than fail with "Unknown
 * tool", we map common aliases to our internal snake_case names.
 *
 * Sources covered:
 *   - Anthropic Claude Code: Read, Write, Edit, Bash, Glob, Grep, WebFetch, WebSearch
 *   - Cline / Roo Code: replace_in_file (already matches), browser_action
 *   - OpenAI tool-use convention: shell, file_read, file_write
 */
// TOOL_ALIASES + canonicalToolName live in ./tool-aliases so the
// permission rule matcher can canonicalise tool names the same way.

/**
 * Failures of one shape before the harness says the approach is wrong.
 *
 * Three, matching the hard stuck-detector: two can be a typo and a correction,
 * three is a pattern. Advice at three rather than a stop, because unlike the
 * identical-input case the call might still be going somewhere.
 */
const REPEATED_APPROACH = 3;

/**
 * The two calls that can only END a turn.
 *
 * The closing pass is handed these and nothing else, so "try once more" is not
 * a move the model has. It is the same exemption `toolsForMode` and
 * `narrowToolsForAgent` already make for the opposite reason: a filter that
 * removes them leaves a turn with no way to finish.
 */
const CLOSING_TOOLS = new Set(['attempt_completion', 'ask_followup_question']);

/**
 * What the harness says to a model it has just disarmed.
 *
 * Written as the user's turn because that is the only role the loop can add to
 * history, and it is never emitted to the transcript: `user-injected` renders
 * as a user BUBBLE, and a harness fact in the user's voice is a lie about who
 * said it. The three identical failures are already on screen as one folded
 * danger row; this is what turns them into an account.
 */
const STUCK_HANDOFF =
  `[harness] The same tool has now failed three times with identical input, so the loop is ` +
  `ending here and your tools have been taken away — there is no "try once more" left. ` +
  `Do not claim the task is done. Say, in a few sentences: what you were trying to do, what ` +
  `you tried, the exact way it kept failing, and the one thing you need (a decision, a file, ` +
  `a correction) to get past it. If that thing is mine to give, ask for it.`;

export class Agent {
  private history: Message[] = [];
  private listeners = new Set<(e: AgentEvent) => void>();
  private currentAbort: AbortController | null = null;
  /** Sticky user-abort flag. `currentAbort` is recreated at the top of every
   *  singleTurn and nulled in its finally, so an abort that lands during tool
   *  execution (after this iteration's stream already completed) would be lost
   *  when the next iteration installs a fresh, non-aborted controller — the loop
   *  would silently keep going. This flag persists across that cycle; runLoop
   *  checks it between iterations to actually stop. */
  private abortRequested = false;
  /** Cached memory digest — invalidated after save_to_memory / forget_memory. */
  private memoryDigest: string = '';
  /**
   * The agent catalogue for the cacheable half, loaded once per workspace.
   *
   * `loadAgentDefs` reads two directories from disk, so it cannot run inside
   * the synchronous prompt builder, and the result has to be byte-stable for
   * the session or the provider's prefix cache restarts every turn. Keyed on
   * the ROOT because a workspace switch rebinds without rebuilding the agent,
   * and a root change already moves the prefix on its own. `undefined` means
   * never loaded, which `null` — no folder open — does not.
   */
  private agentDefs: { name: string; description: string; source?: 'builtin' | 'user' | 'project' }[] = [];
  private agentDefsRoot: string | null | undefined = undefined;
  /**
   * Rolling window of recent tool-execute *results* — (fingerprint, isError).
   * Pre-execute check looks at the tail-3 for two patterns:
   *   - All same fp + all isError → Tier 2 HARD stop (sets `stuck`)
   *   - All same fp (no error req) → Tier 1 SOFT block (returns hint, loop continues)
   */
  private recentResults: Array<{ fp: string; isError: boolean }> = [];

  /**
   * Rolling window of recent FAILURES, by approach rather than by input.
   *
   * `recentResults` fingerprints the exact arguments, which is right for "you
   * just ran this twice" and blind to the shape that actually costs turns.
   * Observed 2026-09-17 on a one-line question: six variations of the same
   * regex in ten seconds — `resolvePath(p:`, `resolvePath(p: string)`,
   * `resolvePath(p`, `resolvePath(`, and two runs of the identical pattern —
   * five of them failing the same way. Every input differed, so neither tier
   * fired, and the loop kept paying for the same mistake.
   *
   * Keyed on (tool, normalised failure), so the same wall hit from slightly
   * different angles counts as the same wall.
   */
  private recentFaults: Array<{ tool: string; shape: string }> = [];

  /** Tool calls this turn, and how many failed — the recap's cost line. */
  private turnCalls = { total: 0, failed: 0 };
  /** Input tokens this turn, summed across model calls. */
  private turnInputTokens = 0;

  /** Set by executeTool when persistent failure detected. runLoop reads
   *  this after each turn and exits with stopReason 'tool-stuck'. */
  private stuck = false;
  /** True for the single pass that follows a stuck turn, in which the model
   *  holds only the two tools that end a turn. See STUCK_HANDOFF. */
  private closingOut = false;
  /**
   * The first external source (web page, search, browser, MCP answer) whose
   * result entered history this turn, or null. While set, a shell command
   * that reaches the network asks first — see `egress-command.ts`. Per turn,
   * because an injected instruction acts where it lands: the model reads it
   * and calls the next tool in the same run.
   */
  private untrustedSource: string | null = null;
  /** The external source that entered the last (or current) turn, or null.
   *  Read by SubagentManager after a child's run. */
  get externalSourceThisTurn(): string | null {
    return this.untrustedSource;
  }

  /** Mid-run steering — user messages typed while the loop is running. runLoop
   *  drains this between iterations (and before exiting on end_turn, which
   *  extends the loop so a message queued during the final stream isn't lost). */
  private pendingUserInputs: SteeringInput[] = [];
  /** True while singleTurn is inside the provider stream (vs executing tools).
   *  Steering during this phase hard-interrupts the stream; during tool
   *  execution it waits for the iteration boundary instead. */
  private streamPhase = false;
  /** Set when enqueueUserInput aborted the in-flight stream — singleTurn's
   *  catch distinguishes this from a user Stop and returns 'steer-interrupt'
   *  so runLoop continues (inject + re-stream) instead of ending the turn. */
  private steerAborted = false;
  /** True while sendMessage/sendRichMessage is awaiting runLoop. Gates
   *  enqueueUserInput so a message queued after the loop already returned
   *  isn't silently swallowed until some future turn. */
  private turnInFlight = false;

  /** Repo-relative paths written this run — feeds the turn recap. */
  private turnTouchedFiles = new Set<string>();

  /** Files this turn wrote, repo-relative. Read after the turn settles by the
   *  post-turn check, which runs OUTSIDE the loop and never steers the model. */
  filesTouchedThisTurn(): string[] {
    return [...this.turnTouchedFiles];
  }

  /** Instrumentation still in the files this run wrote. A file that cannot be
   *  read back (deleted since, outside the root) has nothing to report. */
  private async instrumentationLeftIn(): Promise<LeftInstrumentation[]> {
    const out: LeftInstrumentation[] = [];
    for (const rel of this.turnTouchedFiles) {
      let content: string;
      try {
        content = await this.deps.workspace.readFile(rel);
      } catch {
        continue;
      }
      const lines = instrumentationLines(content);
      if (lines.length > 0) out.push({ path: rel, lines });
    }
    return out;
  }
  /** Ordered trail of files this turn read or wrote — feeds the working set. */
  private turnTrail: string[] = [];
  /** Workspace root this turn started in. Every agent instance shares ONE
   *  WorkspaceService, so binding another project mid-run silently moves the
   *  ground under a running turn — its next write would land in the new repo.
   *  The turn refuses to continue instead. */
  private turnRoot: string | null = null;
  /** Hashes of the cacheable prompt parts from the previous turn, so a
   *  change can name itself. Null until the first turn has built one. */
  private lastPrefixParts: PartHashes | null = null;
  private maxTokensContinues = 0;
  /** Continuations spent this run, progress or not — the hard ceiling. */
  private segmentsThisRun = 0;

  /** Per-turn signals read by runLoop to detect a reasoning-model dead-end:
   *  the turn streamed a thinking block but produced no visible text and no
   *  tool call (gpt-oss / OSS reasoning models sometimes dump the whole
   *  response into the analysis channel, then stop). */
  private lastTurnVisibleOutput = false;
  private lastTurnHadThinking = false;
  private emptyTurnRetries = 0;
  /** The last iteration ended through attempt_completion / ask_followup_question
   *  rather than by the model simply stopping — the two share stop reason
   *  'end_turn' and only one of them has said the task is done. */
  private lastTurnEndedByTool = false;
  /** One completion nudge per run: the record is stated once, not argued. */
  /** The list the model last sent through update_plan — held across turns, the way a plan is. */
  private plan: PlanStep[] | null = null;
  private planNudged = false;
  /** A debug turn's leftover instrumentation was handed back this run —
   *  once, like the plan (debug-mode.ts). */
  private debugNudged = false;
  /** Which run wrote the current plan, and which run is running.
   *
   *  The nudge asserts something about the turn that just ran — "you called
   *  attempt_completion and left these steps open". `planNudged` resets per
   *  run but `this.plan` never did, so a plan left open at the end of one turn
   *  nudged again at the end of the NEXT, unrelated one, listing work from a
   *  conversation ago. The list still feeds `planProgress()` and the dock,
   *  which describe rather than steer. */
  private runSeq = 0;
  private planRun = -1;
  /** Skills whose procedure this session has already been handed or refused
   *  once — the skill gate asks for each one exactly once. */
  private readonly skillsLoaded = new Set<string>();
  /** Skills actually LOADED through run_skill. Their tools join this session
   *  and their checks run for it; a skill the gate merely asked about has
   *  given the model nothing and contributes nothing. */
  private readonly skillsRun = new Set<string>();

  /**
   * A compaction clipped this skill's `run_skill` body out of the transcript.
   *
   * `run_skill` RETURNS the skill text, so that result IS the protocol. Once
   * `pruneToolResults` cuts it to 400 characters the model no longer has it,
   * while `skillsLoaded` goes on saying it was followed — the same shape as a
   * pruned `read_file` body against the read-before-edit invariant, and
   * handled the same way.
   *
   * Only for a skill the model actually RAN. The gate also marks a skill it
   * REFUSED on, deliberately, so a model that decided the skill does not
   * apply is not asked twice; reopening that one is the loop that marking
   * exists to prevent. And `skillsRun` itself is left alone: it is what gives
   * the session the skill's extra tools and its turn-end checks, and
   * compacting a transcript is no reason to revoke a capability.
   */
  forgetSkill(id: string): void {
    if (this.skillsRun.has(id)) this.skillsLoaded.delete(id);
  }
  /** Built tools per skill — the definitions are static, the shell command is
   *  rendered per call, so building them twice is waste. */
  private readonly skillToolCache = new Map<string, Tool[]>();
  /** Turn-end check rounds spent this run. Bounded: a check that keeps
   *  failing is a finding for the reader, not a reason to keep paying for
   *  turns. */
  private skillCheckRounds = 0;
  /** The last tool this run executed — read by the end-of-turn checks below. */
  private lastToolName: string | null = null;
  /** One "you loaded a procedure and stopped" nudge per run. */
  private skillStartNudged = false;

  /** Consecutive auto-compact failures. Two strikes and the loop stops
   *  retrying a call that has failed the same way twice. */
  private autoCompactFailures = 0;

  /** One failover per run — a fallback that also fails surfaces its error. */
  private failoverDone = false;
  /** Re-streams spent on a stream that said nothing at all. One: the same
   *  bound `streamWithRetry` already applies before the stream starts. */
  private silentRestreams = 0;

  constructor(private deps: AgentDeps) {}

  /** Subscribe to agent events. Returns unsubscribe fn. */
  on(fn: (e: AgentEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Calls the model ANNOUNCED but the harness has not settled.
   *
   * A `tool-use-start` with no `tool-execute-end` behind it draws a row that
   * spins for the life of the transcript — and it happens on every recovery
   * path there is: a stream cut at `max_tokens`, a connection drop, a steer,
   * a provider failover. The model re-issues the call under a new id and the
   * old row is left running forever beside the one that did the work (user
   * screenshots 2026-09-14, twice).
   *
   * Tracked HERE, in the one place every event passes through, so a new emit
   * site cannot forget to register with it.
   */
  private announcedCalls = new Set<string>();

  /** A repair the harness made to this model's output, for its habit record. */
  private noteRepair(kind: RepairKind): void {
    this.deps.toolMetrics?.recordRepair?.(this.deps.model, kind);
  }

  private emit(e: AgentEvent): void {
    if (e.type === 'tool-use-start') this.announcedCalls.add(e.id);
    else if (e.type === 'tool-execute-end') this.announcedCalls.delete(e.id);
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* listener errors don't break the loop */
      }
    }
  }

  /**
   * Close the books on calls this turn announced and will never run.
   *
   * Called on every path OUT of an iteration that is not "now execute the
   * tools". The transcript gets a real ending for the row; the model's
   * history is untouched, since these blocks are exactly the ones the
   * recovery already dropped.
   */
  private settleAnnouncedCalls(reason: string): void {
    if (this.announcedCalls.size === 0) return;
    for (const id of [...this.announcedCalls]) {
      this.emit({
        type: 'tool-execute-end',
        id,
        name: '',
        result: `This call was never run — ${reason}.`,
        isError: true,
      });
    }
    this.announcedCalls.clear();
  }

  /** Replace deps mid-session — used when the user changes mode or model. */
  /** The plan as the recap reads it, or undefined when the model never sent one. */
  private planProgress(): { total: number; completed: number; nextStep?: string } | undefined {
    if (!this.plan || this.plan.length === 0) return undefined;
    const open = openSteps(this.plan);
    const next = this.plan.find((s) => s.status === 'in_progress') ?? open[0];
    return {
      total: this.plan.length,
      completed: this.plan.length - open.length,
      ...(next ? { nextStep: next.title } : {}),
    };
  }

  updateDeps(patch: Partial<AgentDeps>): void {
    this.deps = { ...this.deps, ...patch };
  }

  abort(): void {
    // Set the sticky flag unconditionally — even if no stream is in flight
    // right now (e.g. abort lands between the stream completing and the next
    // iteration starting), runLoop's between-iteration check must still see it.
    this.abortRequested = true;
    // A user who hits Stop expects everything to stop — silently firing their
    // queued steering messages as a fresh turn would be surprising.
    this.pendingUserInputs = [];
    if (this.currentAbort) {
      this.currentAbort.abort();
    }
    this.emit({ type: 'aborted' });
  }

  /**
   * Queue a user message while a turn is in flight. When the model is
   * mid-STREAM, the in-flight request is aborted immediately (hard steer):
   * the partial text is salvaged into history, the steering message is
   * injected, and the loop re-streams — the user's words take effect NOW,
   * not after a long completion finishes. During tool execution the message
   * waits for the iteration boundary as before (a running tool can't be
   * safely abandoned mid-write). Returns false when no turn is running —
   * the caller should send normally instead.
   */
  /** True while a turn is streaming or executing tools. Callers that rewrite
   *  history (checkpoint rewind) must refuse while this holds. */
  isRunning(): boolean {
    return this.turnInFlight;
  }

  enqueueUserInput(input: SteeringInput): boolean {
    if (!this.turnInFlight) return false;
    this.pendingUserInputs.push(input);
    if (this.streamPhase && this.currentAbort) {
      this.steerAborted = true;
      this.currentAbort.abort();
    }
    return true;
  }

  /** Drop all queued (not yet injected) steering messages. Returns how many
   *  were dropped so the caller can reconcile its queue indicator. */
  clearPendingInputs(): number {
    const n = this.pendingUserInputs.length;
    this.pendingUserInputs = [];
    return n;
  }

  getHistory(): readonly Message[] {
    return this.history;
  }

  /** Text streamed by the CURRENT iteration, not yet committed to history.
   *  Shares the streaming buffer by reference; null between iterations
   *  (cleared the moment the iteration's blocks are assembled). Used by
   *  session-switch catch-up so a mid-sentence return shows the sentence,
   *  not a gap until the iteration commits. */
  getPartialText(): string {
    return this.liveTextParts?.join('') ?? '';
  }
  private liveTextParts: string[] | null = null;

  /** Reset the conversation. Used when the user starts a new chat. */
  reset(): void {
    this.history = [];
    // The plan belonged to the conversation that is being thrown away.
    this.plan = null;
    this.planRun = -1;
    this.deps.fileStateTracker?.clear();
    this.recentResults = [];
    this.stuck = false;
    this.closingOut = false;
    this.recentFaults = [];
    this.pendingUserInputs = [];
    this.steerAborted = false;
    this.streamPhase = false;
    this.abort();
  }

  // -------------------------------------------------------------------------
  // Compactor surface — called by Compactor to inspect / mutate agent state.
  // -------------------------------------------------------------------------

  /** Replace the full history array. Called by Compactor after summarisation. */
  replaceHistory(messages: Message[]): void {
    this.history = messages;
    // The skill state is a FUNCTION of the history, not a thing a caller
    // restores. Nine call sites install a history — the compactor, the
    // truncating paths, the CLI's resume, and `ensureAgent` replaying a chat
    // off disk — and a rebuilt agent used to come back with both sets empty
    // while the transcript in front of it still held the skill and its body.
    const { ran, legible } = skillsVisibleIn(messages);
    // `skillsRun` is UNIONED, never cleared: it is what gives the session the
    // skill's extra tools and its turn-end checks, and a compaction replaces
    // the history with a summary that mentions no skill at all. Clearing it
    // there would revoke a capability for having tidied a transcript — the
    // same reason the Compactor leaves this set alone when it forgets a body.
    for (const id of ran) this.skillsRun.add(id);
    // `skillsLoaded` is exact, because it answers a question about THIS
    // history: is the body still in front of the model. The Compactor clears
    // it through `forgetSkill` on the summarising path, where the call it was
    // derived from is gone from the messages entirely.
    this.skillsLoaded.clear();
    for (const id of legible) this.skillsLoaded.add(id);
  }

  getProviderId(): ProviderId {
    return this.deps.provider.id;
  }

  getModelId(): string {
    return this.deps.model;
  }

  getContextWindow(): number {
    // 1M opt-in scales the window so the auto-compactor fires at 75% of the
    // real cap instead of 75% of 200k (which would compact ~5× too early and
    // throw away the larger window the user paid for). Shared with the CLI's
    // welcome card, which stated a window without computing one — see
    // `context-window.ts`.
    return contextWindowFor(
      this.deps.provider.id,
      this.deps.model,
      this.deps.provider.models,
      this.deps.anthropic1M?.() === true
    );
  }

  /**
   * Capture the workspace as it stands BEFORE this user message runs, indexed
   * by the message's position in the timeline. This is what "rewind to this
   * point" restores; the per-iteration captures use agent-history length and
   * live in a different index space, which is why they can't serve this.
   * Fire-and-forget — a failed checkpoint must not block the turn.
   */
  private captureCheckpoint(): void {
    const store = this.deps.snapshotStore;
    const chatId = this.deps.currentChatId;
    if (!store || !chatId) return;
    // The message being sent is not in history yet, so the count of authored
    // user messages so far IS its 0-based index.
    const index = this.history.filter(
      (m) =>
        m.role === 'user' &&
        (typeof m.content === 'string' || !m.content.some((b) => b.type === 'tool_result'))
    ).length;
    void store.capture(chatId, index, 'checkpoint').catch((err: unknown) => {
      console.warn('[snapshots] checkpoint capture failed (non-fatal):', err);
    });
  }

  /** Send a user message and run the agentic loop until end_turn. */
  /**
   * `untrustedSource` names text other people wrote that rides IN the
   * message — a GitHub issue, review comments, CI logs a fleet task was
   * briefed with. The egress seatbelt is then armed from the first step, as
   * it would be had the model fetched that text with a tool itself.
   */
  async sendMessage(userText: string, opts: { untrustedSource?: string } = {}): Promise<void> {
    this.captureCheckpoint();
    this.history.push({ role: 'user', content: userText });
    if (this.deps.chatPersistence && this.deps.currentChatId) {
      this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', userText);
    }
    this.emit({ type: 'turn-started' });
    this.turnInFlight = true;
    try {
      const stopReason = await this.runLoop(opts.untrustedSource ?? null);
      // The run is over — this is the only place that knows it. Idempotent: a
      // turn already closed by an error or an abort keeps its endedAt.
      this.emit({ type: 'turn-end', stopReason, final: true });
      void this.deps.hooks?.fire('Stop', { stopReason });
      void this.refreshMarginalia();
    } finally {
      this.turnInFlight = false;
    }
  }

  /**
   * Send a rich multi-block user message (text + images) and run the
   * agentic loop. `blocks` follows the canonical ContentBlock shape from
   * providers/types.ts — image blocks accepted by all vision-capable models.
   */
  async sendRichMessage(blocks: ContentBlock[]): Promise<void> {
    this.captureCheckpoint();
    this.history.push({ role: 'user', content: blocks });
    // Persist the multimodal user turn exactly like sendMessage does —
    // without this a reloaded session loses the text+image message and the
    // first stored message becomes the assistant reply (malformed history).
    if (this.deps.chatPersistence && this.deps.currentChatId) {
      this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', blocks);
    }
    this.emit({ type: 'turn-started' });
    this.turnInFlight = true;
    try {
      const stopReason = await this.runLoop();
      // The run is over — this is the only place that knows it. Idempotent: a
      // turn already closed by an error or an abort keeps its endedAt.
      this.emit({ type: 'turn-end', stopReason, final: true });
      void this.deps.hooks?.fire('Stop', { stopReason });
      void this.refreshMarginalia();
    } finally {
      this.turnInFlight = false;
    }
  }

  /**
   * Re-anchor the notes that point at what this run just wrote.
   *
   * Fire-and-forget on purpose: it is bookkeeping about the NEXT turn's
   * context, the run it follows is already finished, and a failure here must
   * never surface as an error on work that succeeded. A run that wrote nothing
   * does no io at all.
   */
  private async refreshMarginalia(): Promise<void> {
    const root = this.deps.workspace.getRoot();
    const touched = [...this.turnTouchedFiles];
    if (!root || touched.length === 0) return;
    try {
      const { reanchored, stale, cleared } = await refreshTouched(root, touched);
      if (reanchored || stale || cleared) {
        logger.info(
          `[brain] refresh — ${reanchored} re-anchored, ${stale} newly stale, ${cleared} cleared ` +
            `(${touched.length} file${touched.length === 1 ? '' : 's'} written)`
        );
      }
    } catch (err) {
      logger.warn('[brain] refresh failed:', err instanceof Error ? err.message : err);
    }
  }

  /** Inject queued steering messages into history (merging into the trailing
   *  user frame when needed), persist them, and tell the renderer so the
   *  timeline shows the message where it actually entered the conversation. */
  private drainPendingInputs(): void {
    while (this.pendingUserInputs.length > 0) {
      const input = this.pendingUserInputs.shift()!;
      appendSteeringInput(this.history, input);
      if (this.deps.chatPersistence && this.deps.currentChatId) {
        this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', input);
      }
      this.emit({ type: 'user-injected', text: steeringDisplayText(input) });
    }
  }

  private async runLoop(untrustedAtStart: string | null = null): Promise<string> {
    // Each iteration is one round-trip with the model. We keep going as
    // long as the model returns stop_reason 'tool_use' — that means it
    // wants to call tools. Once we get 'end_turn' (or an error) we exit.
    // There is no step cap (user call 2026-09-06: a real task is as many
    // steps as it takes, and a 50-step ceiling stopped a Todo app one
    // verification short). The guards against a runaway are the ones that
    // measure something real: the wall-clock watchdog below, the
    // stuck-detector (3 identical failures), spend limits, auto-compaction.
    // Wall-clock watchdog. A hung tool (network call without timeout,
    // a stuck PTY, a misbehaving MCP server) can pin the loop forever.
    // Bound total runtime at an hour; abort + surface the cause so the
    // user knows what happened.
    const MAX_WALLCLOCK_MS = 60 * 60 * 1000;
    const loopStart = Date.now();
    this.stuck = false;
    this.untrustedSource = untrustedAtStart;
    this.closingOut = false;
    this.recentFaults = [];
    this.abortRequested = false;
    this.emptyTurnRetries = 0;
    this.autoCompactFailures = 0;
    this.turnTouchedFiles.clear();
    this.turnTrail = [];
    this.turnRoot = this.deps.workspace.getRoot();
    this.maxTokensContinues = 0;
    this.segmentsThisRun = 0;
    this.planNudged = false;
    this.debugNudged = false;
    this.runSeq += 1;
    this.turnCalls = { total: 0, failed: 0 };
    this.turnInputTokens = 0;
    this.skillCheckRounds = 0;
    this.lastToolName = null;
    this.skillStartNudged = false;
    this.failoverDone = false;
    this.silentRestreams = 0;
    // Cap reasoning-model dead-end nudges so a model that *only* ever reasons
    // can't spin the loop forever.
    const MAX_EMPTY_RETRIES = 2;
    for (let iter = 0; ; iter++) {
      // User-requested abort takes priority over everything else. abort()
      // fires the in-flight controller (caught mid-stream by singleTurn's catch)
      // AND sets this sticky flag — which we check here so an abort that landed
      // during tool execution or auto-compaction (after this iteration's stream
      // already finished) stops the loop instead of starting a fresh turn with a
      // brand-new, non-aborted controller. abort() already emitted 'aborted'.
      if (this.abortRequested) {
        return 'aborted';
      }
      // Mid-run steering: inject anything the user typed during the previous
      // iteration so the model sees it alongside the tool results.
      this.drainPendingInputs();

      // Orientation recap on a long run. What degrades across fifty steps is
      // not knowledge — that is in the history — but the thread of the task:
      // which files are done, what remains, what was actually asked. Cheap and
      // deterministic; no model call.
      if (iter > 0 && iter % RECAP_EVERY === 0) {
        const recap = buildRecap({
          iteration: iter,
          goal: goalFromHistory(this.history),
          filesWritten: [...this.turnTouchedFiles],
          plan: this.planProgress(),
          trail: this.turnTrail,
          calls: this.turnCalls,
          inputTokens: this.turnInputTokens,
        });
        if (recap) {
          appendSteeringInput(this.history, recap);
        }
      }
      if (Date.now() - loopStart > MAX_WALLCLOCK_MS) {
        this.abort();
        this.emit({
          type: 'error',
          message:
            `Stopped — agent loop exceeded the ${Math.round(MAX_WALLCLOCK_MS / 60_000)}-minute wall-clock budget. ` +
            'A tool call likely hung. Check the audit log for the last in-flight tool, then retry.',
        });
        return 'wallclock-exceeded';
      }
      const stopReason = await this.singleTurn();

      // Anything the stream announced and this iteration will not execute is
      // settled here, before any recovery re-issues it. `tool_use` is the one
      // reason that goes on to run them.
      if (stopReason !== 'tool_use') {
        this.settleAnnouncedCalls(
          stopReason === 'max_tokens'
            ? 'the response was cut off before it finished'
            : stopReason === 'mid-stream-drop'
              ? 'the connection dropped mid-response'
              : stopReason === 'steer-interrupt'
                ? 'you sent a new message first'
                : stopReason === 'failover-retry'
                  ? 'the turn was retried against another provider'
                  : stopReason === 'silent-retry'
                    ? 'the stream stalled before it said anything and was retried'
                  : `the turn ended (${stopReason})`
        );
      }

      // Broadcast live token usage to the Inspector after every turn.
      this.deps.compactor?.broadcastUsage();

      /**
       * The closing pass is the LAST pass.
       *
       * Its tools have already run and its text is already in history, so
       * ending here loses nothing. It has to be unconditional rather than
       * left to the model calling `attempt_completion`: the narrowed list can
       * come back empty (a mode or an agent def that carries neither
       * interaction tool), and a model that then writes prose, or names a
       * tool it no longer holds, would drop straight back into the loop it
       * was just disarmed for.
       */
      if (this.closingOut) return 'tool-stuck';

      // Tier-2 self-correction: executeTool flips `stuck` when a tool
      // failed three times in a row with identical input. Exit cleanly
      // instead of waiting for the 25-iter cap.
      if (this.stuck) {
        // A steering message queued during the stuck turn IS the "your input"
        // this error would ask for — feed it as a fresh turn instead of
        // stranding it invisibly in the queue. New input also invalidates the
        // identical-input premise, so the stuck flag resets.
        if (this.pendingUserInputs.length > 0) {
          this.stuck = false;
          this.recentFaults = [];
          continue;
        }

        /**
         * One closing pass, with nothing left to fail with.
         *
         * The loop used to end right here on a bare error line, and everything
         * the turn had learned went with it: which file it was after, which
         * SEARCH block never matched, what it needed from the user. The person
         * reading got "same tool failed three times" and a transcript to
         * reconstruct it from.
         *
         * This is NOT the end-of-turn steering removed on 2026-08-17. That
         * fired on a turn that had FINISHED — the model had written its
         * summary, the harness sent it back to work, and it wrote a second
         * one. A stuck turn has written no summary at all; this is the first,
         * not a repeat. And the tools are gone for the pass, so the one thing
         * the model cannot do with it is have another go.
         */
        if (!this.closingOut) {
          this.closingOut = true;
          this.stuck = false;
          this.recentResults = [];
          this.recentFaults = [];
          appendSteeringInput(this.history, STUCK_HANDOFF);
          continue;
        }

        // The closing pass came back stuck too, which it has no tools to do.
        // Reachable only if something re-armed the flag; say it plainly.
        this.emit({
          type: 'error',
          message:
            'Stopped — same tool failed three times with identical input. ' +
            'The model needs a different approach or your input.',
        });
        return 'tool-stuck';
      }

      // Hard steer — the stream was interrupted by a queued user message.
      // Loop straight to the top: drainPendingInputs injects it and the next
      // iteration re-streams with the new instruction in context.
      if (stopReason === 'steer-interrupt') continue;

      // Mid-stream connection drop — the partial answer is already salvaged
      // into history; nudge the model to finish. Shares the truncation-
      // continue budget so a flapping connection can't loop forever.
      if (stopReason === 'mid-stream-drop') {
        if (this.maxTokensContinues < MAX_TRUNCATION_CONTINUES && !this.abortRequested) {
          this.maxTokensContinues++;
          const nudge =
            'Your previous message was cut off by a connection drop. ' +
            'Continue exactly where you left off — do not repeat anything you already wrote; ' +
            'if you were about to call a tool, call it now.';
          appendSteeringInput(this.history, nudge);
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
          }
          continue;
        }
        this.emit({
          type: 'error',
          message:
            'The connection kept dropping mid-response. The partial answer is kept — send "continue" to resume.',
        });
        return 'mid-stream-drop';
      }

      // Provider failover — the failed turn never got a first chunk, so the
      // history is untouched; re-streaming against the swapped provider is a
      // clean retry of the same turn.
      if (stopReason === 'failover-retry') continue;

      // Same shape, one provider: the stream said nothing at all, so the
      // history is untouched and re-streaming is a clean retry of this turn.
      if (stopReason === 'silent-retry') continue;

      // Auto-compact fires before the next iteration when context is full.
      // We only compact between turns (never mid-stream) and skip if the
      // stop reason signals we're done looping anyway.
      // Tier-1 first: an LLM-free prune of stale tool bodies often keeps the
      // fill under the summarisation threshold entirely.
      if (stopReason === 'tool_use') {
        try {
          // Said in the transcript: the model now has less in front of it than
          // the reader saw it read, and a file it clipped must be read again.
          const compactor = this.deps.compactor;
          if (compactor?.maybePrunePass?.() && compactor.lastPrune) this.emit({ type: 'context-compacted', kind: 'pruned', ...compactor.lastPrune });
        } catch { /* best-effort */ }
      }
      // A failed auto-compact used to be swallowed whole, so the next
      // iteration found the same over-full context, tried again, and failed
      // the same way — a model call burned per turn for nothing. Two strikes
      // and the loop stops asking; tier-1 pruning still runs above.
      if (
        stopReason === 'tool_use' &&
        this.autoCompactFailures < MAX_AUTO_COMPACT_FAILURES &&
        this.deps.compactor?.shouldAutoCompact()
      ) {
        try {
          const done = await this.deps.compactor.compact({ reason: 'auto', threshold: 0.75 });
          this.autoCompactFailures = 0;
          this.emit({ type: 'context-compacted', kind: 'summarised', beforeTokens: done.beforeTokens, afterTokens: done.afterTokens, keptTurns: done.preservedTurns });
        } catch (err) {
          this.autoCompactFailures++;
          console.warn(
            `[compact] auto-compact failed (${this.autoCompactFailures}/${MAX_AUTO_COMPACT_FAILURES}):`,
            err
          );
          if (this.autoCompactFailures >= MAX_AUTO_COMPACT_FAILURES) {
            // Say it once, where the user can see it: the context is full and
            // the harness can no longer shrink it on its own.
            this.emit({
              type: 'error',
              message:
                'Context is full and automatic compaction is failing. Run /compact manually, or start a new chat to continue.',
            });
          }
        }
      }

      // Dead-end turn: ended with no visible answer and no tool call. Two
      // sub-cases, both bounded by MAX_EMPTY_RETRIES:
      //   - thinking-only — the model dumped everything into the analysis
      //     channel, then stopped ("devamı gelmiyor"). The thinking is dropped
      //     when replayed, so a plain re-stream repeats the stall; inject a
      //     one-shot nudge (history-only, not emitted/persisted, so no synthetic
      //     bubble appears) to force the final answer or tool call.
      //   - fully empty — no text, no tool, no thinking (a transient empty
      //     completion from the provider). There's nothing to nudge, and the
      //     last history message is still the prior user turn, so injecting a
      //     nudge here would create two consecutive user messages (rejected by
      //     Anthropic). Just re-stream — a fresh attempt against identical
      //     context, which usually clears a transient empty response.
      if (
        stopReason === 'end_turn' &&
        !this.lastTurnVisibleOutput &&
        this.emptyTurnRetries < MAX_EMPTY_RETRIES
      ) {
        this.emptyTurnRetries++;
        if (this.lastTurnHadThinking) {
          // The same sentence twice got the same stall twice (sandbox 2,
          // gpt-oss: the model re-planned the README in its reasoning and
          // stopped again). The second nudge forbids the planning outright
          // and names the two shapes an answer can take.
          const text =
            this.emptyTurnRetries === 1
              ? 'Continue. Output your actual response now — write the answer as ' +
                'normal text, or call the tool you described. Do not put it in ' +
                'your reasoning.'
              : 'Your last two responses were reasoning only, and the user saw ' +
                'nothing. Do not reason or plan again. Your next output must be ' +
                'one of two things: the tool call you have already decided on, ' +
                'issued now with its arguments; or the answer itself as plain ' +
                'text.';
          this.history.push({ role: 'user', content: [{ type: 'text', text }] });
        }
        continue;
      }

      // Retries exhausted and the turn is STILL empty — surface it instead of
      // returning end_turn silently (the user would otherwise just see the
      // spinner stop with no answer and no error).
      if (
        stopReason === 'end_turn' &&
        !this.lastTurnVisibleOutput &&
        this.emptyTurnRetries >= MAX_EMPTY_RETRIES
      ) {
        // Queued steering input gives the model fresh context — try it as a
        // new turn before declaring the conversation dead.
        if (this.pendingUserInputs.length > 0) continue;
        this.emit({
          type: 'error',
          message:
            'The model returned an empty response (no text and no tool call) after ' +
            `${MAX_EMPTY_RETRIES} retries. Resend the message, rephrase it, or switch the model.`,
        });
        return 'empty-response';
      }

      if (stopReason !== 'tool_use') {
        // A steering message that arrived during the final stream would be
        // lost if we exited here — extend the loop so it becomes the next
        // turn instead (the iteration top drains it as a fresh user message).
        // Any natural provider stop qualifies, not just end_turn: a
        // max_tokens/stop_sequence cutoff still leaves a live conversation.
        if (
          this.pendingUserInputs.length > 0 &&
          (stopReason === 'end_turn' ||
            stopReason === 'max_tokens' ||
            // A dropped tool call is moot once the user has said something:
            // their message is what the next turn is about.
            stopReason === 'malformed_tool_call' ||
            stopReason === 'stop_sequence')
        ) {
          continue;
        }

        // Output cut off at the length limit (not a tool call, no steering
        // waiting) — nudge the model to finish where it left off instead of
        // leaving a half-written file. Bounded so a model that keeps maxing
        // out can't loop forever.
        if (
          (stopReason === 'max_tokens' || stopReason === 'malformed_tool_call') &&
          this.maxTokensContinues < MAX_TRUNCATION_CONTINUES &&
          this.segmentsThisRun < MAX_SEGMENTS &&
          !this.abortRequested
        ) {
          this.maxTokensContinues++;
          this.segmentsThisRun++;
          if (stopReason === 'max_tokens') this.noteRepair('cut-off');
          // A segment that actually said something refunds its round: the
          // answer is arriving in pieces, which is progress, not a loop.
          if (this.lastTurnVisibleOutput) this.maxTokensContinues = 0;
          /**
           * Two ways a provider can end a turn without the model meaning to,
           * and they need different sentences.
           *
           * The second one used to be invisible: `MALFORMED_FUNCTION_CALL` fell
           * to `mapStopReason`'s default and came back as `end_turn`, so the
           * model emitted a tool call, the provider threw it away, and the
           * harness reported a finished turn — no tool ran, no error surfaced,
           * and the user got whatever text happened to precede the call, often
           * nothing. Found in this machine's own `main.log`, and it is the same
           * class as the `length` mapping that this ladder was built for.
           *
           * Telling it the output was "cut off at the length limit" would be
           * the wrong lesson — nothing was cut off — so the reason picks the
           * sentence, and the budget is shared because both are "the provider
           * ended this for us".
           */
          const nudge =
            stopReason === 'malformed_tool_call'
              ? 'Your last tool call was rejected by the provider as malformed and never ran. ' +
                'Nothing changed. Issue it again, as ONE call with valid JSON arguments, ' +
                'and make it smaller if it carried a large value.'
              : 'Your previous message was cut off at the output length limit. ' +
                'Continue exactly where you left off — do not repeat anything you already wrote.';
          appendSteeringInput(this.history, nudge);
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
          }
          continue;
        }

        // The turn ended — by attempt_completion or by prose — while the plan
        // the model wrote still has open steps. Once per run, hand them back:
        // the case where a three-part request comes back with two parts done
        // and a summary that reads as if all three were. This is the ONLY
        // end-of-turn nudge. A "you stopped without attempt_completion" nudge
        // used to fire on any prose close after a write; the model had
        // finished properly in Turkish, and the nudge bought a second
        // reasoning block and a second summary in English (screenshot
        // 2026-09-02). Data the model wrote can be held against it; a missing
        // ceremony cannot.
        if (
          stopReason === 'end_turn' &&
          !this.planNudged &&
          !this.abortRequested &&
          this.plan &&
          this.planRun === this.runSeq
        ) {
          const open = openSteps(this.plan);
          if (open.length > 0) {
            this.planNudged = true;
            const nudge = buildPlanNudge(open.map((s) => s.title));
            appendSteeringInput(this.history, nudge);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
            }
            continue;
          }
        }

        // A debug turn that ended with its instrumentation still in the files
        // it wrote gets it handed back, once — the step the protocol most
        // often loses (debug-mode.ts).
        if (
          stopReason === 'end_turn' &&
          !this.debugNudged &&
          !this.abortRequested &&
          this.deps.mode.id === 'debug'
        ) {
          const left = await this.instrumentationLeftIn();
          if (left.length > 0) {
            this.debugNudged = true;
            const nudge = buildInstrumentationNudge(left);
            appendSteeringInput(this.history, nudge);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
            }
            continue;
          }
        }

        /**
         * The turn ended ON the skill it just loaded.
         *
         * `run_skill` hands back the largest block this harness ever sends —
         * a whole procedure — and a weak model treats arriving at it as the
         * work: Gemini 3.7 Flash announced "Loading the design skill."
         * and stopped, with the page it was asked for unwritten (user
         * screenshot 2026-09-14; the audit log shows two requests, 24 and 26
         * output tokens, both `success`).
         *
         * This is not the ceremony nudge that was removed in 2026-09-02. That
         * one fired on a proper close and argued about form; this one fires
         * only when the LAST thing the run did was read a procedure — nothing
         * was built, nothing was answered, and the model's own last sentence
         * promised otherwise. Once per run.
         */
        if (
          stopReason === 'end_turn' &&
          !this.abortRequested &&
          !this.skillStartNudged &&
          this.lastToolName === 'run_skill'
        ) {
          this.skillStartNudged = true;
          const nudge =
            'You loaded the procedure and stopped without carrying it out. Loading it is not ' +
            'the work. Start at its first step now and work through the rest — do not ' +
            'summarise the procedure back, and do not load it again.';
          appendSteeringInput(this.history, nudge);
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
          }
          continue;
        }

        // The skills this turn loaded have checks, the turn wrote files they
        // cover, and the harness — not the model — runs them. Only a FAILING
        // check comes back, once per run by default.
        if (
          stopReason === 'end_turn' &&
          !this.abortRequested &&
          this.skillCheckRounds < MAX_SKILL_CHECK_ROUNDS
        ) {
          const report = await this.runSkillChecks();
          if (report) {
            this.skillCheckRounds++;
            appendSteeringInput(this.history, report);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', report);
            }
            continue;
          }
        }

        return stopReason;
      }
    }
  }

  /**
   * The tools this session has beyond the registry's — one skill's, scoped to
   * the session that loaded it. See skills/skill-tools.ts for why they are not
   * in the registry.
   */
  private activeSkillTools(): Tool[] {
    if (this.skillsRun.size === 0) return [];
    const loader = this.deps.skillLoader?.();
    if (!loader) return [];
    const out: Tool[] = [];
    for (const id of this.skillsRun) {
      let built = this.skillToolCache.get(id);
      if (!built) {
        const dir = loader.dirOf(id);
        built = dir ? loader.toolDefsFor(id).map((def) => buildSkillTool(id, def, dir)) : [];
        this.skillToolCache.set(id, built);
      }
      out.push(...built);
    }
    return out;
  }

  /**
   * Run the loaded skills' turn-end checks and report what failed.
   *
   * This is the one end-of-turn mechanism that feeds the model. The three
   * that were removed in 2026-08-17 all steered it on a JUDGEMENT — verify
   * again, review yourself, you did not say you were done — and each bought a
   * second summary. A skill check is not a judgement: the skill's author named
   * a command, the harness ran it, and it exited non-zero. The model is handed
   * an exit code and the output that produced it, which is the same shape as
   * any failing tool result it already knows how to act on.
   *
   * Silent when everything passes, so a clean turn ends where it ended.
   */
  private async runSkillChecks(): Promise<string | null> {
    const loader = this.deps.skillLoader?.();
    if (!loader || this.skillsRun.size === 0) return null;
    const touched = this.filesTouchedThisTurn();
    if (touched.length === 0) return null;

    const failures: Array<{ skill: string; name: string; output: string; code: number }> = [];
    for (const id of this.skillsRun) {
      const entry = loader.get(id);
      if (!entry) continue;
      const files = filesForSkill(touched, entry.frontmatter.paths ?? []);
      if (files.length === 0) continue;
      for (const check of loader.checksFor(id, 'turn-end', files)) {
        if (this.abortRequested) return null;
        const started = Date.now();
        const callId = `skill-check-${id}-${started}`;
        this.emit({
          type: 'tool-execute-start',
          id: callId,
          name: 'skill_check',
          input: { skill: id, command: check.command },
        });
        let output = '';
        let code: number | null = 0;
        try {
          const run = await this.deps.terminal.run(check.command, this.turnRoot ?? undefined, {
            signal: this.currentAbort?.signal,
            timeoutMs: 120_000,
          });
          output = run.output;
          code = run.timedOut ? -1 : run.code ?? 0;
        } catch (err) {
          output = err instanceof Error ? err.message : String(err);
          code = -1;
        }
        this.emit({
          type: 'tool-execute-end',
          id: callId,
          name: 'skill_check',
          result: output || '(no output)',
          isError: code !== 0,
        });
        if (code !== 0) failures.push({ skill: id, name: check.name, output, code: code ?? -1 });
      }
    }
    return failures.length > 0 ? buildCheckReport(failures) : null;
  }

  /** Collapse image blocks in all but the newest image-bearing tool_result
   *  to a text stub. Screenshots earn their tokens once — the model reacts
   *  in the very next turn; after that they're dead weight re-billed every
   *  request. Mutates in-memory history only. */
  private gcHistoryImages(): void {
    let newestIdx = -1;
    for (let i = this.history.length - 1; i >= 0; i--) {
      const msg = this.history[i];
      if (msg?.role !== 'user' || !Array.isArray(msg.content)) continue;
      const hasImage = msg.content.some(
        (b) =>
          b.type === 'tool_result' &&
          Array.isArray(b.content) &&
          b.content.some((c) => c.type === 'image'),
      );
      if (hasImage) { newestIdx = i; break; }
    }
    if (newestIdx === -1) return;

    for (let i = 0; i < newestIdx; i++) {
      const msg = this.history[i];
      if (msg?.role !== 'user' || !Array.isArray(msg.content)) continue;
      for (const block of msg.content) {
        if (block.type !== 'tool_result' || !Array.isArray(block.content)) continue;
        if (!block.content.some((c) => c.type === 'image')) continue;
        block.content = block.content.map((c) =>
          c.type === 'image'
            ? { type: 'text' as const, text: '[older screenshot dropped from context — re-take if you need to see the page again]' }
            : c,
        );
      }
    }
  }

  private async singleTurn(): Promise<string> {
    this.currentAbort = new AbortController();
    // Merge mode-filtered static tools with live MCP tools each turn so
    // newly-connected servers are available without an agent restart.
    // MCP annotations drive classification: readOnlyHint → read-class +
    // parallel/eager-safe + idempotent (retryable); destructiveHint → flagged
    // for the approval overlay. Servers that declare nothing keep the
    // conservative defaults (sequential, non-destructive, non-retryable).
    // An org policy can forbid a server outright. Filtering the metas is
    // what keeps the server's name out of the model's attention as well as
    // its tools; the server is read from the meta because `mcpToolName`
    // sanitizes and can truncate, so the wire name does not carry it.
    const mcpMetas = this.deps.mcp
      ? allowedMcpByPolicy(this.deps.mcp.listTools(), this.deps.orgPolicy)
      : [];
    // The MODE gate, which MCP tools never went through. Every host builds
    // `deps.tools` with `toolsForMode(mode)` and no manager, so the static
    // half is filtered and this half was not — `ask` declares
    // `allowed: ['read', 'mcp-read']` and omits `mcp-all` on purpose, and it
    // was handed every connected tool including the writers.
    const mcpTools = this.deps.mcp ? mcpMetas
      .filter((meta) => modeAllowsMcp(this.deps.mode, meta))
      .map((meta) => ({
      capability: mcpCapabilityFor(meta),
      ...mcpFlagsFor(meta),
      definition: {
        name: mcpToolName(meta.serverName, meta.toolName),
        description: meta.description ?? `MCP tool ${meta.toolName} from ${meta.serverName}`,
        input_schema: meta.inputSchema as import('../providers/types').ToolDefinition['input_schema']
      },
      execute: async (input: Record<string, unknown>) =>
        this.deps.mcp!.callTool(meta.serverName, meta.toolName, input)
    })) : [];
    // The registry is now sized so that every tool it holds is worth its place
    // in the model's attention — there is nothing to budget away. MCP servers
    // can still push the list long; that is the user's own configuration and
    // theirs to trim.
    const allTools = allowedByPolicy(
      [...this.deps.tools, ...mcpTools, ...this.activeSkillTools()],
      this.deps.orgPolicy
    );
    // The closing pass after a stuck turn keeps only the calls that END one,
    // so the account it is asked for cannot turn into a fourth attempt.
    const effectiveTools = this.closingOut
      ? allTools.filter((t) => CLOSING_TOOLS.has(t.definition.name))
      : allTools;
    const profile = profileForModel(this.deps.provider.id, this.deps.model);
    const toolDefs: ToolDefinition[] = effectiveTools.map((t) => t.definition);

    // Screenshot GC — image blocks in old tool_results are a recurring token
    // tax (re-sent every turn while they sit in history). Keep only the
    // NEWEST image-bearing tool_result; older ones collapse to a text stub.
    // In-memory only: persistence already stored the original frame.
    this.gcHistoryImages();

    // Lazily load the memory digest once per session; invalidated after
    // save_to_memory / forget_memory tool calls.
    if (this.deps.memory && !this.memoryDigest) {
      this.memoryDigest = await this.deps.memory.getAutoLoadedDigest();
    }

    // Lazily load project DNA from .vellum/dna.json (cached by caller).
    const workspaceRoot = this.deps.workspace.getRoot();

    // The agent catalogue, but only when this turn can actually dispatch one.
    // `effectiveTools` is the list after the mode filter, the host's removals
    // and the org policy, so this asks the one question that matters: is
    // `new_task` in front of the model right now. Listing agents it cannot
    // reach is the same lie as naming a built-in that does not exist.
    const canDispatch = effectiveTools.some((t) => t.definition.name === 'new_task');
    if (canDispatch && this.agentDefsRoot !== workspaceRoot) {
      this.agentDefsRoot = workspaceRoot;
      this.agentDefs = await loadAgentDefs(workspaceRoot)
        .then((defs) =>
          defs.map((d) => ({
            name: d.name,
            description: d.description || d.name,
            source: d.source,
          }))
        )
        .catch(() => []);
    }
    const dna = workspaceRoot && this.deps.dnaScanner
      ? await this.deps.dnaScanner.load(workspaceRoot).catch(() => null)
      : undefined;

    // Design taste profile — .vellum/taste.md, the user's own aesthetic
    // standards. Read per turn (tiny file); powers the design loop: when the
    // agent iterates on UI with screenshots, it iterates TOWARD this.
    let taste: string | undefined;
    if (workspaceRoot) {
      try {
        const fsp = await import('node:fs/promises');
        const raw = await fsp.readFile(
          (await import('node:path')).join(workspaceRoot, '.vellum', 'taste.md'),
          'utf-8',
        );
        taste = raw.trim().slice(0, 8 * 1024) || undefined;
      } catch { /* no taste file — section omitted */ }
    }

    // The project brain. The map is session-stable and rides in the cacheable
    // half; the claims are selected per turn from the working set and ride in
    // the volatile half. Both come from one reader so the two halves cannot
    // disagree about what the brain says.
    const workingSet = buildWorkingSet(this.turnTrail, {
      dependents: (p) => this.deps.dependencyGraph?.dependents(p) ?? [],
    });
    // The request itself is what the symbol index answers, so it is read out
    // of the history rather than guessed at from the trail.
    const lastUserMessage = [...this.history].reverse().find((m) => m.role === 'user');
    const requestText =
      typeof lastUserMessage?.content === 'string'
        ? lastUserMessage.content
        : (lastUserMessage?.content ?? [])
            .map((b) => (b.type === 'text' ? b.text : ''))
            .join(' ');
    const brain = workspaceRoot
      ? await readBrainForTurn(workspaceRoot, workingSet, requestText)
      : { map: undefined, mapGeneratedOn: undefined, notes: undefined, symbols: undefined };
    const brainMap = brain.map;

    // What the guide actually handed this turn. One line, and only when it
    // handed something — this is the signal to watch while the app runs
    // (`[brain]` in userData/logs/main.log), because everything else about
    // the feature is invisible from outside the prompt.
    if (brain.map || brain.notes || brain.symbols) {
      const parts: string[] = [];
      if (brain.symbols?.length) parts.push(`${brain.symbols.length} symbols`);
      if (brain.notes?.docs.length) parts.push(`${brain.notes.docs.length} project rules`);
      if (brain.notes?.scoped.length) parts.push(`${brain.notes.scoped.length} file notes`);
      if (brain.notes?.pitfalls.length) parts.push(`${brain.notes.pitfalls.length} pitfalls`);
      if (brain.map) parts.push('map');
      logger.info(`[brain] turn — ${parts.join(', ') || 'nothing matched'}`);
    }

    // Workspace map — getAllFiles is cached for a minute, and dropped by the
    // write tools, a snapshot restore and every execute_command. There is no
    // file watcher behind it, whatever the old comment here said; the minute
    // is what bounds a change made outside the app entirely.
    const fileMap = workspaceRoot
      ? await this.deps.workspace
          .getAllFiles()
          .then((files) => buildFileMap(files.map((f) => f.path)) || undefined)
          .catch(() => undefined)
      : undefined;

    // The cacheable half — identical for the life of the session, so the
    // provider's prefix cache holds across turns. Anything that moves per
    // turn belongs in the volatile block below, NOT here.
    let system = buildSystemPrompt({
      modelName: this.deps.model,
      // A model the catalogue says cannot send parallel calls is told to send
      // one. Unknown models — a fetched OpenRouter slot — default to true,
      // which is what the OpenAI-compatible API itself defaults to.
      parallelToolCalls:
        this.deps.provider.models.find((m) => m.id === this.deps.model)
          ?.supportsParallelToolUse !== false,
      mode: this.deps.mode,
      family: familyForModel(this.deps.provider.id, this.deps.model),
      workspaceRoot: workspaceRoot ?? undefined,
      skills: this.deps.skillLoader?.()?.list().map((s) => ({
        id: s.id,
        description: s.description || s.name,
        ...(s.frontmatter.paths && s.frontmatter.paths.length > 0
          ? { paths: s.frontmatter.paths }
          : {}),
      })),
      agents: canDispatch ? this.agentDefs : undefined,
      claudemd: this.deps.claudemd?.getCached(),
      memoryDigest: this.memoryDigest || undefined,
      dna: dna ?? undefined,
      taste,
      brainMap,
      brainMapGeneratedOn: brain.mapGeneratedOn,
      shell: agentShellDialect(),
    });

    // Which part of the cacheable half moved, when one does.
    //
    // The split exists so the provider's prefix cache holds across a session,
    // and the audit log shows it does not always: one archived conversation
    // ran 97 requests on a single model and produced three distinct prefixes,
    // the second appearing seven minutes in with no model or mode switch. The
    // log records the hash of the WHOLE half, so the change was visible and
    // its cause was not. Each one re-reads the prefix — measured 77% of this
    // harness's input comes from a provider cache, so it is a real bill.
    //
    // Not an error: a user editing their CLAUDE.md mid-session should change
    // it. This says what moved, so the next time it is a fact rather than
    // archaeology.
    const prefixParts = hashParts({
      family: familyForModel(this.deps.provider.id, this.deps.model),
      mode: this.deps.mode,
      workspaceRoot,
      skills: this.deps.skillLoader?.()?.list().map((s) => s.id),
      claudemd: this.deps.claudemd?.getCached(),
      memoryDigest: this.memoryDigest || undefined,
      dna,
      taste,
      brainMap,
      shell: agentShellDialect(),
    });
    const prefixNote = describePrefixChange(
      this.lastPrefixParts,
      prefixParts,
      Math.round(system.length / 4)
    );
    if (prefixNote) logger.info(prefixNote);
    this.lastPrefixParts = prefixParts;

    // The half that changes every turn. Rides at the END of the history so
    // it never invalidates the prefix above it.
    const volatileContext = buildVolatileContext({
      workingSet,
      ...(brain.notes ? { brainNotes: brain.notes } : {}),
      ...(brain.symbols ? { brainSymbols: brain.symbols } : {}),
      tightContext: profile.tier === 'compact',
      rules: this.deps.rules?.active(),
      devServers: this.deps.devServers?.(),
      activePreview: this.deps.activePreview?.(),
      coreFiles: this.deps.coreFiles?.(),
      toolHints: this.deps.toolHints?.(this.deps.model),
      churn: this.deps.churn?.(),
      gitConnection: this.deps.gitConnection?.(),
      fileMap,
      // The brain's map.md went into the cacheable half above; the directory
      // map is then the poorer of two copies in the more expensive place.
      hasProjectMap: !!brainMap,
    });

    // Plan mode — append hard directive so the model does not attempt to call
    // write or shell tools even if they appear in the tool list.
    if (this.deps.permissionEngine?.getMode() === 'plan') {
      system += '\n\n---\nPLAN MODE ACTIVE. Do NOT use any write or shell tools (Edit, Write, Bash, MCP execute, etc.). Produce a plan describing what you would do, then await user approval to switch out of plan mode.';
    }

    // The prefix's identity, recorded with every request this turn makes.
    // `prefix-stability.test.ts` holds that no per-turn signal is BUILT into
    // the system prompt; this is the other half — whether it actually stayed
    // identical across a live session. A watcher re-reading CLAUDE.md, a
    // skills list that reordered, a taste.md that changed: each moves it, and
    // the only symptom is a bill nobody can account for.
    const systemSha256 = LLMAuditLog.hashPrompt(system);

    // Buffers we accumulate during streaming. The assistant message is
    // assembled from these and pushed to history once the turn completes.
    // `liveTextParts` shares the array reference so getPartialText() can
    // read the in-flight iteration (session-switch catch-up).
    const textParts: string[] = [];
    this.liveTextParts = textParts;
    const thinkingParts: string[] = [];
    const thinkingSignature = { value: '' };
    const toolUses: { id: string; name: string; input: Record<string, unknown> }[] = [];

    // Eager execution — a tool call whose input JSON finished streaming can
    // start running while the model is still streaming the REST of the turn
    // (subsequent tool calls, trailing text). Only side-effect-free calls
    // qualify, and only while every call streamed so far this turn is safe —
    // that keeps the ordering semantics identical to the post-stream batch
    // executor (a read that follows a write still observes the write, because
    // a write disables eager start for everything after it). executeTool never
    // rejects, so a turn that errors mid-stream can't leak an unhandled
    // rejection from an already-started read.
    const eagerStarted = new Map<string, Promise<{ content: string; isError: boolean }>>();
    const isEagerSafe = (tu: { name: string }): boolean =>
      tu.name === 'new_task' || this.isCallParallelSafe(tu);

    // Audit log — capture turn start time before the stream starts.
    const auditTs = Date.now();
    let auditTtftMs: number | undefined;
    let auditInputTokens: number | undefined;
    let auditOutputTokens: number | undefined;
    let auditCacheReadTokens: number | undefined;
    let auditCacheWriteTokens: number | undefined;
    let redactionCount = 0;

    /**
     * One request, one row.
     *
     * `LLMAuditLog` says it records every outbound LLM request, and everything
     * downstream reads it that way: `SpendManager.computeUsage` sums the rows
     * and `digestRequests` ranks models by failure RATE. This function had two
     * call sites — the end of a successful turn and the provider-error catch —
     * and `streamTurn` has eight exits. The four in between are requests that
     * WENT OUT and did not complete: a stream that repeated itself, one that
     * stalled, the attempt before a silent re-stream, and a connection that
     * died after visible output. Each wrote nothing, so the two failures with
     * no HTTP status and no provider message — the two with no trace anywhere
     * else in the system — were the two the log could not see, and a model
     * that stalls on every turn read as a 0% failure rate.
     *
     * A failure keeps whatever the request already told us. The old error
     * branch dropped the token counts and the time-to-first-token outright,
     * which is how a runaway stream came to cost real tokens and report none.
     *
     * A user's own Stop is not a call here. The request went out, but nothing
     * failed, and putting it in a model's failure rate is the same lie
     * pointing the other way.
     */
    const recordAudit = (failure?: { kind: string; shape?: string }): void => {
      const log = this.deps.auditLog;
      if (!log) return;
      const lastUserMsg = [...this.history].reverse().find((m) => m.role === 'user');
      const promptText = lastUserMsg ? JSON.stringify(lastUserMsg.content) : '';
      void log.record({
        ts: auditTs,
        provider: this.deps.provider.id,
        model: this.deps.model,
        chatId: this.deps.currentChatId,
        ...(auditInputTokens !== undefined ? { inputTokens: auditInputTokens } : {}),
        ...(auditOutputTokens !== undefined ? { outputTokens: auditOutputTokens } : {}),
        ...(auditCacheReadTokens !== undefined ? { cacheReadTokens: auditCacheReadTokens } : {}),
        ...(auditCacheWriteTokens !== undefined
          ? { cacheWriteTokens: auditCacheWriteTokens }
          : {}),
        redactionCount,
        userMessageSha256: LLMAuditLog.hashPrompt(promptText),
        systemSha256,
        durationMs: Date.now() - auditTs,
        ...(auditTtftMs !== undefined ? { ttftMs: auditTtftMs } : {}),
        status: failure ? 'error' : 'success',
        ...(failure ? { errorKind: failure.kind } : {}),
        ...(failure?.shape ? { errorShape: failure.shape } : {}),
      });
    };

    // Spend limit check — hard-block if daily/monthly cap exceeded.
    if (this.deps.spendManager) {
      try {
        await this.deps.spendManager.assertNotBlocked();
      } catch (err) {
        if (err instanceof SpendLimitError) {
          this.emit({ type: 'error', message: err.message });
          return 'spend-limit';
        }
        throw err;
      }
    }

    // Stream-inactivity watchdog. A provider that stalls mid-stream (hung
    // connection, overloaded cloud model, dropped socket) produces no chunks
    // but never errors — the `for await` would block until the 15-min wall-clock
    // cap. Abort the turn if no chunk arrives for STREAM_IDLE_MS so the user
    // gets a clear "model stopped responding" instead of an infinite spinner.
    const STREAM_IDLE_MS = 120_000;
    let streamIdledOut = false;
    // The other way a stream never ends: chunks keep coming and say the same
    // thing. See runaway-stream.ts.
    const runaway = new RunawayDetector();
    let streamLooped = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const armIdleWatchdog = (): void => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        streamIdledOut = true;
        this.currentAbort?.abort();
      }, STREAM_IDLE_MS);
    };

    try {
      // Wrap the provider stream in retry: a transient 429 / 502-504 / dropped
      // socket on connection-open is retried (1s → 2s → 4s) instead of killing
      // the turn outright. streamWithRetry only retries BEFORE the first chunk —
      // once output has started it can't re-attempt without duplicating, so a
      // mid-stream failure surfaces as a MidStreamError (unwrapped below). The
      // shared abort signal cancels both the in-flight request and the backoff.
      // Privacy redaction — when the user has enabled any redaction category
      // (redactSecrets is on by default), scrub secrets/PII/paths from the
      // OUTBOUND request. Redaction runs on a deep copy so stored history and
      // the on-screen transcript keep the original text; only what leaves for
      // the provider is scrubbed.
      let outboundSystem = system;
      // Append the per-turn workspace state to the LAST message rather than
      // storing it. History stays clean (the block would otherwise pile up
      // one stale copy per turn), and the prefix above it stays byte-stable
      // so the provider's cache holds. The OpenAI translation splits a mixed
      // user message into tool messages + a trailing user message, so this
      // lands in the right place on both shapes.
      // Every tool call in history must be answered before anything is sent.
      // The frame is closed where it is opened now, so this is the net under
      // that — and the ONLY thing that can heal a chat whose broken frame was
      // already written to SQLite and replayed at construction. Repaired in
      // place: a conversation that has been made sendable once stays sendable.
      this.history = repairToolFrames(this.history);
      let outboundMessages = this.history;
      if (volatileContext && outboundMessages.length > 0) {
        const last = outboundMessages[outboundMessages.length - 1]!;
        const asBlocks: ContentBlock[] =
          typeof last.content === 'string'
            ? [{ type: 'text', text: last.content }]
            : last.content;
        outboundMessages = [
          ...outboundMessages.slice(0, -1),
          { ...last, content: [...asBlocks, { type: 'text', text: volatileContext }] },
        ];
      }
      if (this.deps.privacy) {
        const p = this.deps.privacy.get();
        if (p.redactSecrets || p.redactPii || p.redactFilePaths) {
          const rSys = this.deps.privacy.redactPrompt(system);
          // Redact what is ACTUALLY going out, not the stored history: reading
          // from `this.history` here threw away the volatile workspace context
          // appended just above, and redactSecrets is on by default — so the
          // working set, the dev servers and the live preview reached the model
          // only for users who had turned redaction off.
          const rMsgs = this.deps.privacy.redactInputObject(outboundMessages);
          outboundSystem = rSys.text;
          outboundMessages = rMsgs.value;
          redactionCount = rSys.matches.length + rMsgs.matches.length;
        }
      }

      const stream = streamWithRetry(
        () => this.deps.provider.stream(
          {
            model: this.deps.model,
            system: outboundSystem,
            messages: outboundMessages,
            tools: toolDefs,
            toolChoice: { type: 'auto' },
            beta1M: this.deps.anthropic1M?.() ?? false,
            effort: this.deps.effort?.(),
            signal: this.currentAbort!.signal
          },
          this.deps.apiKey
        ),
        { signal: this.currentAbort.signal }
      );

      let lastStopReason = 'end_turn';
      this.lastTurnEndedByTool = false;

      this.steerAborted = false;
      this.streamPhase = true;
      const timing = new StreamTiming(Date.now());
      armIdleWatchdog();
      for await (const chunk of stream) {
        armIdleWatchdog();
        if (chunk.type === 'text-delta') timing.text(chunk.text.length);
        if (
          (chunk.type === 'text-delta' || chunk.type === 'thinking-delta') &&
          !streamLooped &&
          runaway.feed(chunk.type === 'text-delta' ? 'text' : 'thinking', chunk.text)
        ) {
          streamLooped = true;
          this.currentAbort?.abort();
          break;
        }
        // Anthropic reports the real prompt-token count on message_start and
        // sends 0 on message_delta/stop; OpenAI-compat reports it on stop.
        // Capture from whichever carries a non-zero value so spend + audit
        // don't undercount input tokens.
        if (chunk.type === 'message-start') {
          const startInput = chunk.usage?.inputTokens ?? 0;
          if (startInput > 0) auditInputTokens = startInput;
        }
        // Capture token counts from the terminal message-stop chunk.
        if (chunk.type === 'message-stop') {
          // Absent means the provider never said, which is not zero. The
          // `> 0` guard this replaces was a workaround for providers that
          // asserted zero; they no longer do, so a real zero is kept as one.
          if (chunk.usage.inputTokens !== undefined) auditInputTokens = chunk.usage.inputTokens;
          if (chunk.usage.outputTokens !== undefined) auditOutputTokens = chunk.usage.outputTokens;
          if (chunk.usage.cacheReadTokens !== undefined) {
            auditCacheReadTokens = chunk.usage.cacheReadTokens;
          }
          if (chunk.usage.cacheWriteTokens !== undefined) {
            auditCacheWriteTokens = chunk.usage.cacheWriteTokens;
          }
        }
        const handled = this.handleChunk(chunk, {
          textParts,
          thinkingParts,
          thinkingSignature,
          toolUses
        });
        if (handled.stopReason) lastStopReason = handled.stopReason;
        // Eager start — the call's input is final at tool-use-stop. The
        // every() guard covers calls that have STARTED streaming too (name is
        // known at tool-use-start), so a pending write anywhere in the turn
        // disables eager start even before its input completes.
        if (
          chunk.type === 'tool-use-stop' &&
          !this.abortRequested &&
          toolUses.every(isEagerSafe)
        ) {
          const tu = toolUses.find((t) => t.id === chunk.id);
          if (tu) eagerStarted.set(tu.id, this.executeTool(tu));
        }
      }
      this.streamPhase = false;
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }

      // Streaming health, recorded where the answer is still provider-shaped.
      // A buffered response is the provider's doing and no renderer change can
      // fix it — saying so in the log stops the next investigation from
      // starting at the wrong end. Taken BEFORE the runaway check below: a
      // stream that repeated itself streamed, and the measurement is the same
      // one the failing row now carries.
      const shape = timing.shape();
      if (shape) {
        auditTtftMs = shape.ttftMs;
        const line = `stream ${this.deps.model}: ${describeShape(shape)}`;
        if (looksBuffered(shape)) logger.warn(`${line} — arrived buffered, not streamed`);
        else logger.info(line);
      }

      if (streamLooped) {
        recordAudit({ kind: 'stream-loop' });
        this.emit({
          type: 'error',
          message:
            'Stopped — the model is repeating itself: the same passage streamed three times over. ' +
            'Retry, or switch to a larger model.',
        });
        return 'stream-loop';
      }

      // Weak-model salvage: the turn ended with an attempt_completion call
      // printed as literal JSON in the text channel (gpt-oss "harmony" leak —
      // no native tool call streamed). Strip it before the text reaches
      // history/persistence, and tell the renderer to repair the segment it
      // already painted.
      //
      // Only a `strong` leak (the two-key {result, command_to_run} signature)
      // is stripped — a bare {result} object is indistinguishable from a
      // legitimate JSON answer a coding model was asked to produce, so we
      // leave it untouched rather than risk deleting real output. The salvage
      // preserves everything the JSON carried: any prose before it stays, the
      // result text is re-shown unless the prose already states it, and a
      // non-empty command surfaces as a fenced suggestion (mirroring the
      // native attempt_completion card). If the strip would leave the turn
      // empty (blank result, no prose, no command) we bail — an empty
      // assistant turn is never appended, which would break provider
      // strict-alternation on the next send.
      if (toolUses.length === 0 && textParts.length > 0 && lastStopReason === 'end_turn') {
        const salvage = salvageCompletionLeak(textParts.join(''));
        if (salvage) {
          this.noteRepair('completion-leak');
          textParts.length = 0;
          if (salvage.rebuilt) textParts.push(salvage.rebuilt);
          this.emit({ type: 'text-replace-tail', find: salvage.find, replace: salvage.replace });
        }
      }

      // A tool the model typed in its chat template's own syntax — Gemma 4's
      // `<tool_call:name{…}<tool_call|>` or `<call:name k:v/>` — in the text,
      // with no native call streamed. The call is complete, so it becomes the call:
      // synthetic tool uses the loop executes as if the provider had parsed
      // them, and the typed form leaves the transcript and the history.
      if (toolUses.length === 0 && textParts.length > 0 && lastStopReason === 'end_turn') {
        const known = new Set(this.deps.tools.map((t) => t.definition.name));
        const typed = extractTextualToolCalls(textParts.join(''), known);
        if (typed) {
          this.noteRepair('typed-tool-call');
          textParts.length = 0;
          if (typed.kept) textParts.push(typed.kept);
          this.emit({ type: 'text-replace-tail', find: typed.find, replace: typed.replace });
          typed.calls.forEach((call, i) => {
            const id = `typed-${Date.now().toString(36)}-${i}`;
            const input = unwrapClosingToolArgs(call.name, call.input);
            if (input !== call.input) this.noteRepair('tag-wrapped-args');
            toolUses.push({ id, name: call.name, input });
            this.emit({ type: 'tool-use-start', id, name: call.name });
            this.emit({ type: 'tool-use-stop', id, finalInput: input });
          });
          lastStopReason = 'tool_use';
          logger.info(`typed tool call salvaged from ${this.deps.model}: ${typed.calls.map((c) => c.name).join(', ')}`);
        }
      }

      // A tool the model TYPED instead of calling. Same family, different
      // shape: the text ends with a read_file's arguments and nothing ran.
      // Unlike the completion leak there is nothing to reconstruct — the call
      // simply never happened — so the garbage comes out of both the visible
      // transcript and history, where it would otherwise be re-sent every turn.
      if (textParts.length > 0) {
        const joined = textParts.join('');
        const { kept, leak } = stripToolArgLeak(joined);
        if (leak) {
          this.noteRepair('arg-leak');
          textParts.length = 0;
          if (kept) textParts.push(kept);
          this.emit({ type: 'text-replace-tail', find: leak, replace: '' });
        }
      }

      // A chat-template control token the provider let through — Gemma's
      // `<channel|>` closing a sentence before its call (screenshot
      // 2026-09-06). One at the tail leaves the transcript through the same
      // repair; any inside the text leave history, and the renderer scrubs
      // its own copy.
      if (textParts.length > 0) {
        const joined = textParts.join('');
        const tail = trailingTemplateTokens(joined);
        if (tail) this.emit({ type: 'text-replace-tail', find: tail, replace: '' });
        const clean = stripTemplateTokens(joined);
        if (clean !== joined) {
          textParts.length = 0;
          if (clean) textParts.push(clean);
        }
      }

      // Build the assistant message we just received and append.
      const assistantBlocks: ContentBlock[] = [];
      if (thinkingParts.length > 0) {
        assistantBlocks.push({
          type: 'thinking',
          text: thinkingParts.join(''),
          // Carry the cryptographic signature so the next agent loop
          // iteration can replay this message to Anthropic without it
          // being rejected for a missing/invalid signature.
          ...(thinkingSignature.value ? { signature: thinkingSignature.value } : {})
        });
      }
      if (textParts.length > 0) {
        assistantBlocks.push({ type: 'text', text: textParts.join('') });
      }
      // Committed (or about to be) — stop exposing it as in-flight partial.
      this.liveTextParts = null;
      for (const tu of toolUses) {
        assistantBlocks.push({
          type: 'tool_use',
          id: tu.id,
          name: tu.name,
          input: tu.input
        });
      }
      if (assistantBlocks.length > 0) {
        this.history.push({ role: 'assistant', content: assistantBlocks });
        if (this.deps.chatPersistence && this.deps.currentChatId) {
          this.deps.chatPersistence.appendMessage(
            this.deps.currentChatId,
            'assistant',
            assistantBlocks
          );
        }
      }

      this.lastTurnVisibleOutput = textParts.length > 0 || toolUses.length > 0;
      this.lastTurnHadThinking = thinkingParts.length > 0;

      // NEVER final here. One iteration ending is not the run ending, and this
      // method cannot know which it is: runLoop continues on a max_tokens
      // cutoff, an empty-turn retry, queued steering, a mid-stream drop and a
      // failover — five paths, none visible from inside a single turn. Guessing
      // meant a max_tokens cutoff mid-run closed the turn, the next iteration's
      // message-start opened a fresh one, and one run rendered as two "Worked
      // for X" blocks with the second continuing the first's work.
      //
      // A run is one user message. sendMessage owns the closing turn-end, after
      // runLoop has actually returned.
      this.emit({ type: 'turn-end', stopReason: lastStopReason, final: false });

      // What this model turn cost, as an event.
      //
      // The audit log below has carried these numbers all along, but it is a
      // main-process file: a headless run (`vellum task --json`, which is what
      // the eval harness drives) had no way to see them, so every measurement
      // of this harness was scored on pass/fail and tool counts — blind to the
      // one currency that matters. This harness sends 61 input tokens for
      // every output token; a change that moves tokens and not pass rate is
      // invisible without this line.
      if (auditInputTokens !== undefined || auditOutputTokens !== undefined) {
        this.turnInputTokens += auditInputTokens ?? 0;
        this.emit({
          type: 'token-usage',
          inputTokens: auditInputTokens ?? 0,
          outputTokens: auditOutputTokens ?? 0,
          ...(auditCacheReadTokens !== undefined ? { cacheReadTokens: auditCacheReadTokens } : {}),
          ...(auditCacheWriteTokens !== undefined
            ? { cacheWriteTokens: auditCacheWriteTokens }
            : {}),
        });
      }

      // Fire-and-forget audit record — never blocks the agent loop.
      recordAudit();
      this.deps.toolMetrics?.recordTurn?.(this.deps.model);
      // The answer written as reply text AND as the completion's result: the
      // user reads it twice (deepseek-flash, 2026-09-29). Counted, not cut —
      // the two are often worded differently and neither is safe to drop.
      if (
        toolUses.some((tu) => tu.name === 'attempt_completion') &&
        textParts.join('').trim().length > 0
      ) {
        this.noteRepair('said-twice');
      }

      // Fire-and-forget snapshot capture after every assistant turn.
      // Failures are non-fatal — log and continue the agent loop.
      if (this.deps.snapshotStore && this.deps.currentChatId) {
        const _chatId = this.deps.currentChatId;
        const _store = this.deps.snapshotStore;
        const _turnIdx = this.history.length;
        void _store.capture(_chatId, _turnIdx).then(() => {
          _store.enforceLimit(_chatId, 50);
        }).catch((err: unknown) => {
          console.warn('[snapshots] capture failed (non-fatal):', err);
        });
      }

      // If the model wants tools, execute them and append a user message
      // carrying the tool_result blocks. Anthropic requires all
      // tool_results in a single user message.
      if (lastStopReason === 'tool_use' && toolUses.length > 0) {
        const resultBlocks: ContentBlock[] = [];
        // Multitask: when the model fires several `new_task` dispatches in one
        // turn, run them concurrently — that's the whole point of the mode
        // ("aynı anda birden fazla subagent"). Each dispatch spends almost all
        // its wall-clock awaiting its own LLM calls, so they genuinely overlap.
        // Mixed turns and single calls stay strictly sequential: file writes
        // and shell commands can race each other.
        // Concurrency: consecutive parallel-safe calls (independent reads /
        // searches with no side effects, plus multitask new_task dispatches)
        // run via Promise.all; a write / shell / interactive / unknown call
        // forms a sequential barrier IN PLACE, so batch order preserves the
        // model's call order and a read after a write still sees the write.
        // Each tool_result maps to its tool_use because batches never reorder.
        // A call the stream loop already eager-started resolves through its
        // stored promise; everything else executes here in batch order.
        const runOrReuse = (tu: { id: string; name: string; input: Record<string, unknown> }) =>
          eagerStarted.get(tu.id) ?? this.executeTool(tu);
        const batches = partitionToolBatches(toolUses, isEagerSafe);
        try {
          for (const batch of batches) {
            // Seeing-agent channel: a tool that returned images (take_screenshot)
            // packs them into the tool_result as canonical image blocks so a
            // vision model actually SEES the rendered page. Text-only providers
            // drop the image blocks in their own translation layer.
            const toResultBlock = (
              tu: { id: string; name: string; input: Record<string, unknown> },
              raw: {
                content: string;
                isError?: boolean;
                images?: Array<{ mediaType: string; base64: string }>;
                untrustedSource?: string;
              },
            ): ContentBlock => {
              // A failed call still carries text when a subagent returned a
              // partial report, so the result's own claim counts either way.
              const source =
                raw.untrustedSource ??
                (raw.isError ? null : untrustedSourceOf(TOOL_ALIASES[tu.name] ?? tu.name, tu.input));
              if (source) this.untrustedSource ??= source;
              const result = source ? { ...raw, content: frameUntrustedResult(raw.content, source) } : raw;
              return {
              type: 'tool_result',
              tool_use_id: tu.id,
              content:
                result.images && result.images.length > 0
                  ? [
                      { type: 'text' as const, text: result.content },
                      ...result.images.map((img) => ({
                        type: 'image' as const,
                        source: { type: 'base64' as const, media_type: img.mediaType, data: img.base64 },
                      })),
                    ]
                  : result.content,
              is_error: result.isError
              };
            };

            if (batch.parallel) {
              const blocks = await Promise.all(
                batch.calls.map(async (tu): Promise<ContentBlock> => toResultBlock(tu, await runOrReuse(tu)))
              );
              resultBlocks.push(...blocks);
            } else {
              for (const tu of batch.calls) {
                resultBlocks.push(toResultBlock(tu, await runOrReuse(tu)));
              }
            }
          }
        } finally {
          // The frame closes whatever happened inside it. A tool that threw,
          // a stop pressed mid-batch, a window closing between the assistant
          // message and its results — each one used to leave tool_use blocks
          // with nothing answering them, and the provider rejects the WHOLE
          // conversation from then on ("insufficient tool messages following
          // tool_calls message", HTTP 400): not the turn, the conversation,
          // because the malformed frame is in history and replays with every
          // later message. Three files written, the turn interrupted, and
          // every message after it refused (user screenshot 2026-09-14).
          const answered = new Set(
            resultBlocks.map((b) => (b.type === 'tool_result' ? b.tool_use_id : ''))
          );
          for (const tu of toolUses) {
            if (answered.has(tu.id)) continue;
            resultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              content: INTERRUPTED_RESULT,
              is_error: true,
            });
          }
          // The round is over, whatever happened inside it. This sits in the
          // frame-closing `finally` for the same reason that repair does: a
          // batch that threw, was stopped mid-way, or lost its window is
          // exactly the round an automation wants to hear about. `name` joins
          // the tools it touched, because `HookManager.matches` regex-tests
          // `name` — so a matcher of one tool matches the round that used it.
          const batchNames = toolUses.map((t) => t.name);
          void this.deps.hooks?.fire('PostToolBatch', {
            name: batchNames.join(','),
            tools: batchNames,
            count: toolUses.length,
            failed: resultBlocks.filter(
              (b) => b.type === 'tool_result' && b.is_error === true
            ).length,
          });

          this.history.push({ role: 'user', content: resultBlocks });
          // Persist the tool_result frame too — without it the stored
          // history is malformed (tool_use blocks with no matching result)
          // and a reloaded session shows tool calls with no raw output.
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(
              this.deps.currentChatId,
              'user',
              resultBlocks
            );
          }
        }

        // Intercept terminal-style tools that signal "wait for the user".
        // ask_followup_question fires the AskFollowupCard in the renderer;
        // attempt_completion is the model's final summary. In both cases we
        // must NOT recurse — the loop would just have the model produce
        // more tokens repeating itself (the bug the user reported: "model
        // soru sorduktan sonra beklesin"). Tool_result is still pushed
        // above so history stays well-formed for the next user turn.
        const terminalTool = toolUses.find(
          (tu) =>
            tu.name === 'ask_followup_question' || tu.name === 'attempt_completion'
        );
        if (terminalTool) {
          this.lastTurnEndedByTool = true;
          return terminalTool.name === 'ask_followup_question'
            ? 'awaiting_user'
            : 'end_turn';
        }
      }

      return lastStopReason;
    } catch (err) {
      // Hard steer — enqueueUserInput aborted the stream because the user
      // typed a new instruction. Salvage the partial VISIBLE text into
      // history (thinking without text is dropped: an assistant message
      // whose only block is unsigned thinking replays as empty content,
      // which providers reject), then signal runLoop to inject + re-stream.
      // Streamed-but-unexecuted tool_use blocks are dropped with the turn —
      // without matching results they'd poison the history.
      if (this.steerAborted) {
        this.steerAborted = false;
        if (textParts.length > 0) {
          const salvage: ContentBlock[] = [];
          if (thinkingParts.length > 0) {
            salvage.push({
              type: 'thinking',
              text: thinkingParts.join(''),
              ...(thinkingSignature.value ? { signature: thinkingSignature.value } : {})
            });
          }
          salvage.push({ type: 'text', text: textParts.join('') });
          this.history.push({ role: 'assistant', content: salvage });
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'assistant', salvage);
          }
        }
        this.lastTurnVisibleOutput = true;
        return 'steer-interrupt';
      }
      if (streamIdledOut) {
        // Nothing arrived, so there is nothing a retry could duplicate — the
        // same reason `streamWithRetry` may retry before the stream starts.
        // The watchdog is armed BEFORE the first chunk, so this branch is also
        // how a slow time-to-first-token looks: a queued free-tier route or a
        // cold model. Ending the run there made the user resend the message by
        // hand and paid for the whole prefix again.
        const nothingArrived =
          textParts.length === 0 && thinkingParts.length === 0 && toolUses.length === 0;
        if (nothingArrived) {
          if (this.silentRestreams < 1) {
            this.silentRestreams += 1;
            logger.warn(
              `[agent] no stream data for ${Math.round(STREAM_IDLE_MS / 1000)}s and nothing had arrived — re-streaming the turn`
            );
            // The re-stream is the harness recovering; the request still
            // failed, and a recovery nobody can count is a cost nobody sees.
            recordAudit({ kind: 'silent-retry' });
            return 'silent-retry';
          }
          if (await this.swapToFallback()) return 'failover-retry';
        }
        // No shape: the error in hand is OUR abort, and `aborted` in the log
        // would read as the user's Stop. The kind is the whole of what is
        // known, which is why it is recorded at all.
        recordAudit({ kind: 'stream-idle' });
        this.emit({
          type: 'error',
          message:
            `Stopped — model stopped responding (no stream data for ${Math.round(STREAM_IDLE_MS / 1000)}s). ` +
            (nothingArrived ? 'Retried once and it stalled again. ' : '') +
            'The provider or connection stalled. Retry, or switch the model/server.',
        });
        return 'stream-idle';
      }
      if (this.currentAbort?.signal.aborted) {
        return 'aborted';
      }
      // Mid-stream connection drop AFTER visible output began — salvage the
      // partial into history (same shape as the hard-steer salvage above) and
      // let runLoop nudge the model to continue instead of killing the turn.
      // Streamed-but-unexecuted tool_use blocks are dropped: without matching
      // results they'd poison the history; the nudge tells the model to
      // re-issue the call.
      if (err instanceof MidStreamError && textParts.length > 0) {
        const salvage: ContentBlock[] = [];
        if (thinkingParts.length > 0) {
          salvage.push({
            type: 'thinking',
            text: thinkingParts.join(''),
            ...(thinkingSignature.value ? { signature: thinkingSignature.value } : {})
          });
        }
        salvage.push({ type: 'text', text: textParts.join('') });
        this.history.push({ role: 'assistant', content: salvage });
        if (this.deps.chatPersistence && this.deps.currentChatId) {
          this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'assistant', salvage);
        }
        this.lastTurnVisibleOutput = true;
        // A real provider failure, whatever the nudge below recovers. This one
        // HAS a message — the MidStreamError's cause is the socket or the SDK.
        recordAudit({ kind: 'mid-stream-drop', shape: providerErrorShape(err) });
        return 'mid-stream-drop';
      }
      // Provider failover — a transient error (429/5xx/network) survived every
      // retry, or the account is out of credit (never retried: nothing will
      // change), and the stream never started (MidStreamError means output
      // already began; failing over there would duplicate it). Swap to the
      // configured fallback handle once per run and re-stream this same turn.
      if (
        !this.failoverDone &&
        this.deps.failover &&
        !(err instanceof MidStreamError) &&
        (isRetryableProviderError(err) || isBillingProviderError(err))
      ) {
        if (await this.swapToFallback()) return 'failover-retry';
      }
      // Fire-and-forget audit record for failed turns. The classifier reads the
      // HTTP status and nothing else, so an error carrying none lands in
      // `unknown` — half the failures in this machine's audit log. The shape
      // says what it was without the log starting to hold content.
      const errorKind = classifyProviderError(err);
      recordAudit({ kind: errorKind, shape: providerErrorShape(err) });
      this.emit({
        type: 'error',
        message: formatProviderError(err, this.deps.provider.displayName, this.deps.model),
        // The class and the provider travel with the words, so the chat can
        // say it in the reader's language and offer the one way back that
        // fits (settings for a key, another model for an empty account).
        ...(isProviderErrorKind(errorKind) ? { errorKind, provider: this.deps.provider.displayName } : {}),
      });
      return 'error';
    } finally {
      this.streamPhase = false;
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      this.currentAbort = null;
    }
  }

  private handleChunk(
    chunk: StreamChunk,
    bufs: {
      textParts: string[];
      thinkingParts: string[];
      thinkingSignature: { value: string };
      toolUses: { id: string; name: string; input: Record<string, unknown> }[];
    }
  ): { stopReason?: string } {
    switch (chunk.type) {
      case 'message-start':
        this.emit({ type: 'message-start' });
        return {};
      case 'text-delta':
        bufs.textParts.push(chunk.text);
        this.emit({ type: 'text-delta', text: chunk.text });
        return {};
      case 'thinking-delta':
        bufs.thinkingParts.push(chunk.text);
        this.emit({ type: 'thinking-delta', text: chunk.text });
        return {};
      case 'thinking-signature':
        // Internal-only: signature is stored on the assistant message but
        // not surfaced to the UI. Anthropic uses it to verify that the
        // thinking block we replay is the same one it produced.
        bufs.thinkingSignature.value = chunk.signature;
        return {};
      case 'tool-use-start':
        bufs.toolUses.push({ id: chunk.id, name: chunk.name, input: {} });
        this.emit({ type: 'tool-use-start', id: chunk.id, name: chunk.name });
        return {};
      case 'tool-input-delta':
        this.emit({
          type: 'tool-input-delta',
          id: chunk.id,
          partialJson: chunk.partialJson
        });
        return {};
      case 'tool-use-stop': {
        // Patch the recorded tool_use with the parsed final input — the
        // form that reaches history, the transcript and the renderer alike.
        const tu = bufs.toolUses.find((t) => t.id === chunk.id);
        const finalInput = tu ? unwrapClosingToolArgs(tu.name, chunk.finalInput) : chunk.finalInput;
        if (finalInput !== chunk.finalInput) this.noteRepair('tag-wrapped-args');
        if (tu) tu.input = finalInput;
        this.emit({
          type: 'tool-use-stop',
          id: chunk.id,
          finalInput
        });
        return {};
      }
      case 'message-stop':
        return { stopReason: chunk.stopReason };
    }
  }

  /**
   * Whether a queued tool call is safe to run concurrently with its siblings
   * this turn. Resolves the call to its Tool the same way executeTool does
   * (alias-aware) and reads the derived parallel-safe trait. MCP calls resolve
   * through the manager's tool metas — a readOnlyHint from the server marks
   * them safe. Unknown / mode-filtered calls stay NOT safe, so a turn
   * containing one falls back to sequential execution.
   */
  private isCallParallelSafe(tu: { name: string }): boolean {
    const resolvedName = TOOL_ALIASES[tu.name] ?? tu.name;
    const tool = this.deps.tools.find((t) => t.definition.name === resolvedName);
    if (tool) return isToolParallelSafe(tool);
    if (isMcpToolName(resolvedName) && this.deps.mcp) {
      const target = resolveMcpTool(this.deps.mcp, resolvedName);
      if (!target) return false;
      const meta = this.deps.mcp
        .listTools()
        .find((m) => m.serverName === target.serverName && m.toolName === target.toolName);
      return meta?.readOnlyHint === true;
    }
    return false;
  }

  /**
   * Run a tool, auto-retrying ONCE on a transient failure when the tool is
   * idempotent. A thrown transient error is retried; a second throw propagates
   * so the caller's catch (PostToolUseFailure) still fires. A returned isError
   * that's transient is retried and the second result used. Non-idempotent
   * tools (writes, shell) are never retried — a first attempt may have already
   * partially applied.
   */
  private async execWithTransientRetry(
    tool: Tool,
    input: Record<string, unknown>,
    ctx: ToolContext
  ): Promise<ToolResult> {
    const TRANSIENT_RETRY_MS = 500;
    const canRetry = isToolIdempotent(tool);

    let first: ToolResult;
    try {
      first = await tool.execute(input, ctx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (canRetry && !ctx.signal.aborted && isTransientToolError(msg)) {
        await this.sleep(TRANSIENT_RETRY_MS, ctx.signal);
        return tool.execute(input, ctx); // a second throw propagates to the caller's catch
      }
      throw err;
    }

    if (first.isError && canRetry && !ctx.signal.aborted && isTransientToolError(first.content)) {
      await this.sleep(TRANSIENT_RETRY_MS, ctx.signal);
      try {
        return await tool.execute(input, ctx);
      } catch (err) {
        // The retry threw — surface it as a normal error result rather than
        // escalating a transient retry into the exception path.
        return { content: err instanceof Error ? err.message : String(err), isError: true };
      }
    }

    return first;
  }

  /** Abortable delay used by the transient-retry backoff. Resolves early if
   *  the turn's abort signal fires so a retry never outlives a user stop. */
  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const onAbort = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Refuse a call the way a tool failure is refused.
   *
   * Three rejections used to `return { content, isError: true }` and nothing
   * else: unparseable arguments, arguments truncated mid-value, and the skill
   * gate. Both halves of that matter. The transcript row was announced by
   * `tool-use-start` during the stream and never settled, so it sat open; and
   * `recentResults` never learned the call had failed, so `tail3` stayed empty
   * and NO stuck tier could fire — a model whose arguments never parse re-sent
   * the same call until the 60-minute wall clock, since there is no iteration
   * cap by design.
   *
   * Every refusal now lands here: the row settles, the result is recorded
   * under the same fingerprint the tiers compare, and three identical
   * refusals stop the loop like three identical failures do.
   *
   * Use this while the row is still UNANNOUNCED — before the single
   * `tool-execute-start` further down `executeTool`. A rejection after that
   * point calls `settleRefusal` directly, or the transcript gets two starts
   * for one call.
   */
  private refuseCall(
    tu: { id: string; name: string; input: Record<string, unknown> },
    resolvedName: string,
    message: string,
    errorKind: ToolErrorKind
  ): { content: string; isError: boolean } {
    this.emit({ type: 'tool-execute-start', id: tu.id, name: tu.name, input: tu.input });
    return this.settleRefusal(tu, resolvedName, message, errorKind);
  }

  /**
   * The bookkeeping half, for a rejection whose row is already open.
   *
   * Five of them were not doing it: the PreToolUse hook block, the policy
   * `ask` with nobody to ask, the hook's PermissionRequest deny, the user's
   * own deny, and the closing-pass refusal below them. Each emitted
   * `tool-execute-end` inline and returned, so none reached `recentResults` —
   * and that is the ONLY input the stuck tiers read.
   *
   * It bit hardest exactly where it fired. A permission decision is
   * DETERMINISTIC: a deny rule denies the same call every time, so a model
   * re-sending it cannot make progress by definition. The one repetition
   * guaranteed to run to the sixty-minute wall clock was the one the brake
   * could not see.
   *
   * `errorKind` is REQUIRED, on both halves. It used to be optional "for the
   * callers that have not been looked at" — and an omitted kind reads as
   * `fault` everywhere downstream, so six gates working exactly as written
   * were counted against `toolFaultRate` by default. Every caller has been
   * looked at now; a new refusal site has to say which it is.
   */
  private settleRefusal(
    tu: { id: string; name: string; input: Record<string, unknown> },
    resolvedName: string,
    message: string,
    errorKind: ToolErrorKind
  ): { content: string; isError: boolean } {
    this.emit({
      type: 'tool-execute-end',
      id: tu.id,
      name: tu.name,
      result: message,
      isError: true,
      errorKind
    });
    this.recentResults.push({
      fp: `${resolvedName}::${stableStringify(tu.input)}`,
      isError: true,
    });
    if (this.recentResults.length > 5) this.recentResults.shift();
    /**
     * WHOSE error it was, for anything that reads the archive back — the same
     * write the bottom of `executeTool` makes, which no refusal has ever
     * reached: every one of them returns above it. Measured on this machine's
     * archive, `tool_outcomes` held six rows and every one was an `exit`, so
     * the table created to separate the three kinds had never recorded the
     * kind it was least able to infer from anything else.
     */
    if (this.deps.chatPersistence && this.deps.currentChatId) {
      this.deps.chatPersistence.saveToolOutcome(this.deps.currentChatId, tu.id, errorKind);
    }
    return { content: message, isError: true };
  }

  /**
   * Swap to the configured fallback handle, once per run. Returns whether it
   * happened, so a caller can re-stream the same turn against it. Safe only
   * where the stream produced nothing: with output already visible, a second
   * provider would repeat it.
   */
  private async swapToFallback(): Promise<boolean> {
    if (this.failoverDone || !this.deps.failover) return false;
    const fb = await this.deps.failover().catch(() => null);
    if (!fb) return false;
    this.failoverDone = true;
    this.deps.provider = fb.provider;
    this.deps.apiKey = fb.apiKey;
    this.deps.model = fb.model;
    this.emit({
      type: 'failover',
      provider: fb.provider.id,
      providerName: fb.provider.displayName,
      model: fb.model,
    });
    return true;
  }

  private async executeTool(tu: {
    id: string;
    name: string;
    input: Record<string, unknown>;
  }): Promise<{ content: string; isError: boolean; untrustedSource?: string }> {
    const toolStartMs = Date.now();
    // Ground check: the workspace this turn started in must still be bound.
    // Every session shares one WorkspaceService, so switching projects while a
    // turn runs would otherwise point its next write at a repo the
    // conversation was never about.
    const rootNow = this.deps.workspace.getRoot();
    if (this.turnRoot !== null && rootNow !== this.turnRoot) {
      this.abortRequested = true;
      const message =
        `The workspace changed while this turn was running (was ${this.turnRoot}, now ${rootNow ?? 'none'}). ` +
        'Stopping before this tool call so nothing is written to the wrong repository. ' +
        'Re-open the original project and resend the request.';
      // Surface it as a failed call, not a silent stop — the user needs to see
      // WHY the turn ended where it did.
      this.emit({ type: 'tool-execute-end', id: tu.id, name: tu.name, result: message, isError: true });
      return { content: message, isError: true };
    }
    // Resolve the tool name with alias fallbacks. Different model families
    // emit slightly different canonical tool names — Anthropic's Claude Code
    // uses `Edit` / `Read` / `Bash`, Cline / Roo align with our snake_case
    // (`replace_in_file`, `read_file`, `execute_command`). We accept both.
    const resolvedName = TOOL_ALIASES[tu.name] ?? tu.name;

    // Two-tier self-correction guard.
    //   Tier 1 — SOFT: last 2 same fp → 3rd identical call returns hint.
    //   Tier 2 — HARD: last 3 same fp + all isError → sets `stuck`, runLoop
    //                  exits with 'tool-stuck' after this turn.
    const fingerprint = `${resolvedName}::${stableStringify(tu.input)}`;
    const exempt =
      resolvedName === 'ask_followup_question' ||
      resolvedName === 'attempt_completion';
    const tail3 = this.recentResults.slice(-3);
    const tail2 = this.recentResults.slice(-2);

    if (!exempt) {
      // Tier 2 — persistent failure: kill the loop.
      if (
        tail3.length === 3 &&
        tail3.every((r) => r.fp === fingerprint && r.isError)
      ) {
        this.stuck = true;
        const msg =
          `Stopped: "${resolvedName}" failed three times in a row with the same ` +
          `input. The agent loop will end. Reassess the approach — read different ` +
          `files, change arguments, or ask the user before retrying.`;
        // The harness stopping the loop, not the tool failing: the three
        // results that got it here carry their own kinds.
        return this.refuseCall(tu, resolvedName, msg, 'refusal');
      }

      // Tier 1 — identical-call repeat: nudge the model, keep looping.
      if (
        tail2.length === 2 &&
        tail2.every((r) => r.fp === fingerprint)
      ) {
        const msg =
          `Tool "${resolvedName}" was just invoked twice with identical input. ` +
          `Skipping the third identical call — try different arguments, a ` +
          `different tool, or summarise what you've learned.`;
        return this.refuseCall(tu, resolvedName, msg, 'refusal');
      }
    }

    // Unparseable arguments that even the JSON-repair pass refused — tell
    // the model exactly what went wrong instead of letting the tool throw a
    // misleading "missing required field" error. new_task is exempt: it
    // parses __invalidJson itself (parallel dispatches arrive as
    // concatenated JSON objects by design).
    if ('__invalidJson' in tu.input && resolvedName !== 'new_task') {
      const raw = String(tu.input['__invalidJson']).slice(0, 500);
      return this.refuseCall(
        tu,
        resolvedName,
        `Your arguments for "${resolvedName}" were not valid JSON and could not be repaired. ` +
          `Re-issue the tool call with a single well-formed JSON object. Received: ${raw}`,
        // A FAULT, not a refusal: `fault` covers the tool's own failure AND a
        // call the model got wrong — a missing argument, a malformed shape.
        // Nothing here declined a call it could have attempted; there was no
        // call to attempt. Reading it as a refusal would take the one thing
        // `toolFaultRate` most needs to see out of the rate.
        'fault'
      );
    }

    // Arguments that parsed ONLY because a cut-off value was closed for them.
    // The call is not run: a truncated diff reads as a missing marker and
    // sends the model to fix punctuation it got right, and a truncated
    // `content` would be written to disk as a whole file. new_task is exempt
    // for the same reason as above.
    if (TRUNCATED_ARGS_KEY in tu.input && resolvedName !== 'new_task') {
      return this.refuseCall(
        tu,
        resolvedName,
        `Your arguments for "${resolvedName}" were cut off before they ended, so the call was not run — ` +
          `nothing changed. Re-issue it. If the argument is large, make the edit smaller or split it across calls.`,
        // Malformed for the same reason as above — the value ends mid-string.
        'fault'
      );
    }

    this.lastToolName = resolvedName;

    if (resolvedName === 'run_skill' && typeof tu.input['skill'] === 'string') {
      const loadedId = tu.input['skill'].trim();
      this.skillsLoaded.add(loadedId);
      this.skillsRun.add(loadedId);
    }

    // A skill that names the files it covers is asked for BEFORE they are
    // written, once per session. See `skill-gate.ts` for why the prompt alone
    // was not enough.
    if (isGatedTool(resolvedName)) {
      const target = typeof tu.input['path'] === 'string' ? tu.input['path'].trim() : '';
      if (target) {
        const skills = this.deps.skillLoader?.()?.list() ?? [];
        const id = gatingSkill(
          skills.map((s) => ({ id: s.id, paths: s.frontmatter.paths })),
          target,
          this.skillsLoaded
        );
        if (id) {
          // Marked here, not when run_skill returns: the model may decide the
          // skill does not apply and write anyway, and a gate that re-fires
          // on that decision is a loop, not a rule.
          this.skillsLoaded.add(id);
          return this.refuseCall(tu, resolvedName, gateRefusal(id, target), 'refusal');
        }
      }
    }

    /**
     * The closing pass has no tools, and that has to bite HERE too.
     *
     * Narrowing `effectiveTools` only changes what the model is offered, and a
     * model that names a tool anyway still reached `deps.tools` and ran it —
     * so the pass asked for an account and handed back a fourth attempt at the
     * exact call that had just failed three times. The list is the promise;
     * this is the promise being kept.
     */
    if (this.closingOut && !CLOSING_TOOLS.has(resolvedName)) {
      const msg =
        `"${resolvedName}" is not available. This turn is over — say what you tried ` +
        `and what you need, and stop.`;
      return this.refuseCall(tu, resolvedName, msg, 'refusal');
    }

    /**
     * The org policy has to bite here too, for the reason above it: the
     * list is what the model is SHOWN, and a name it carries from its own
     * transcript — after a compaction, or because the policy changed
     * mid-session — reaches `deps.tools` without passing the list again.
     * A refusal, not a fault: the harness is declining a call it could
     * otherwise have attempted.
     */
    const policyBlock = policyRefusal(
      resolvedName,
      this.deps.orgPolicy,
      isMcpToolName(resolvedName) && this.deps.mcp
        ? resolveMcpTool(this.deps.mcp, resolvedName)?.serverName
        : undefined
    );
    if (policyBlock) return this.refuseCall(tu, resolvedName, policyBlock, 'refusal');

    // The MCP meta, resolved once: the mode check below and the Tool built
    // from it must agree, and re-resolving is how two answers drift apart.
    const mcpTarget = isMcpToolName(resolvedName) && this.deps.mcp
      ? resolveMcpTool(this.deps.mcp, resolvedName)
      : null;
    const mcpMeta = mcpTarget && this.deps.mcp
      ? this.deps.mcp
          .listTools()
          .find((m) => m.serverName === mcpTarget.serverName && m.toolName === mcpTarget.toolName)
      : undefined;

    // The second gate, the shape the org policy already uses: narrowing the
    // turn's list is not enough on its own, because a name can come from the
    // model's own transcript after a mode change. A `refusal`, not a fault —
    // the harness is declining a call it could otherwise have attempted.
    const modeBlock = mcpMeta ? mcpModeRefusal(this.deps.mode, mcpMeta) : null;
    if (modeBlock) return this.refuseCall(tu, resolvedName, modeBlock, 'refusal');

    const tool = this.deps.tools.find((t) => t.definition.name === resolvedName) ??
      this.activeSkillTools().find((t) => t.definition.name === resolvedName) ??
      (mcpTarget && this.deps.mcp
        ? (() => {
            const mgr = this.deps.mcp!;
            const { serverName, toolName } = mcpTarget;
            return {
              capability: mcpMeta ? mcpCapabilityFor(mcpMeta) : ('mcp-all' as ToolCapability),
              ...(mcpMeta
                ? mcpFlagsFor(mcpMeta)
                : { destructive: false, parallelSafe: false, idempotent: false }),
              definition: { name: resolvedName, description: '', input_schema: { type: 'object' as const, properties: {} } },
              execute: async (input: Record<string, unknown>) => mgr.callTool(serverName, toolName, input)
            };
          })()
        : undefined);
    this.emit({
      type: 'tool-execute-start',
      id: tu.id,
      name: tu.name,
      input: tu.input
    });

    // PreToolUse — hooks may block execution before the tool runs.
    const blockResult = await this.deps.hooks?.fire('PreToolUse', {
      name: tu.name,
      input: tu.input
    });
    if (blockResult?.outcome === 'block') {
      const reason = blockResult.reason ?? 'Blocked by hook';
      return this.settleRefusal(tu, resolvedName, reason, 'refusal');
    }

    // Permission engine check — runs after hook check, before tool execution.
    if (this.deps.permissionEngine && tool) {
      const capClass = toolCapabilityToClass(tool.capability);
      // Use the canonical (alias-resolved) name for permission decisions so a
      // deny rule keyed to `Bash` still blocks a call the model emitted as
      // `execute_command`. extractFirstArg + decideForTool must agree on name.
      const firstArg = extractFirstArg(resolvedName, tu.input);
      const decision = this.deps.permissionEngine.decideForTool(
        resolvedName,
        firstArg,
        capClass,
        tu.input,
        this.untrustedSource
      );

      if (decision.outcome === 'deny') {
        const reason = decision.reason ?? `Tool "${tu.name}" is not allowed in the current permission mode.`;
        // One of the twelve events `HooksTab` has always offered with nothing
        // behind it. `by` names which of the three refusal sources answered,
        // since they are three different facts to automate on.
        void this.deps.hooks?.fire('PermissionDenied', {
          name: tu.name,
          input: tu.input,
          reason,
          by: 'policy',
        });
        return this.settleRefusal(tu, resolvedName, reason, 'refusal');
      }

      /**
       * An `ask` nobody can answer is a refusal, not a pass.
       *
       * The branch below is guarded on the QUEUE as well as the outcome,
       * and had no else — so a host holding a PermissionEngine and no
       * approval surface fell past it and ran the call. The engine returns
       * `ask` for catastrophe-class shell lines even in bypass mode, on its
       * own stated grounds that the user opted out of routine prompts and
       * not out of a seatbelt; with nobody to ask, the fall-through removed
       * exactly that seatbelt. No host ships this shape today, which is why
       * it was invisible — and it is the precondition for any unattended
       * host (`vellum task`, `vellum serve`) ever being given an engine.
       */
      if (decision.outcome === 'ask' && !this.deps.toolApprovalQueue) {
        const reason =
          decision.reason ??
          `"${tu.name}" needs confirmation and this session has nobody to ask.`;
        void this.deps.hooks?.fire('PermissionDenied', {
          name: tu.name,
          input: tu.input,
          reason,
          by: 'policy',
        });
        return this.settleRefusal(tu, resolvedName, reason, 'refusal');
      }

      if (decision.outcome === 'ask' && this.deps.toolApprovalQueue) {
        /**
         * A hook may answer the policy question before a human is asked.
         *
         * It can only TIGHTEN: `block` denies, and `continue` falls through
         * to the ordinary prompt. There is deliberately no path from a hook
         * to `allow` — a hook must not be able to grant permission the engine
         * withheld, which is why this reads the answer rather than folding it
         * into `decision`.
         */
        const hookAnswer = await this.deps.hooks?.fire('PermissionRequest', {
          name: tu.name,
          input: tu.input,
          capability: tool.capability,
          destructive: tool.destructive ?? false,
        });
        if (hookAnswer?.outcome === 'block') {
          const reason = hookAnswer.reason ?? `A hook denied "${tu.name}".`;
          void this.deps.hooks?.fire('PermissionDenied', {
            name: tu.name,
            input: tu.input,
            reason,
            by: 'hook',
          });
          return this.settleRefusal(tu, resolvedName, reason, 'refusal');
        }

        const approvalDecision = await this.deps.toolApprovalQueue.request({
          toolName: tu.name,
          summary: summariseToolCall(tu.name, tu.input),
          details: JSON.stringify(tu.input ?? {}, null, 2),
          destructive: tool.destructive ?? false,
          capability: toolCapabilityToApprovalCap(tool.capability),
          ...(decision.source === 'seatbelt' ? { seatbelt: true, reason: decision.reason } : {}),
        });

        if (approvalDecision.decision === 'deny') {
          const reason = `User denied "${tu.name}".`;
          void this.deps.hooks?.fire('PermissionDenied', {
            name: tu.name,
            input: tu.input,
            reason,
            by: 'user',
          });
          return this.settleRefusal(tu, resolvedName, reason, 'refusal');
        }

        // "Allow & remember" — persist an exact-match allow rule for this
        // invocation. Uses the public PermissionEngine.getRulesStore()
        // accessor; the previous intersection-type cast collapsed to never
        // because rulesStore is private on the class.
        if (approvalDecision.remember && this.deps.permissionEngine) {
          const rulesStore = this.deps.permissionEngine.getRulesStore();
          if (rulesStore) {
            const pattern = firstArg ? `${resolvedName}(${firstArg})` : resolvedName;
            const existing = rulesStore.getRuleSet();
            const already = [...existing.global, ...existing.workspace].some(
              (r: { pattern: string; effect: string }) =>
                r.pattern === pattern && r.effect === 'allow'
            );
            if (!already) {
              // Persist to global rules (user-level, survives workspace changes).
              const globalRules = existing.global
                .filter((r: { source?: string }) => r.source === 'global')
                .map((r: { source?: string; pattern: string; effect: string }) => ({
                  pattern: r.pattern,
                  effect: r.effect as 'allow' | 'deny',
                }));
              void rulesStore.saveGlobal([
                ...globalRules,
                { pattern, effect: 'allow' as const },
              ]);
            }
          }
        }
      }
    }

    if (!tool) {
      // Distinguish "tool doesn't exist anywhere" from "tool exists but
      // current mode filtered it out". The latter is the common case when
      // the model tries to write while the user is in Plan / Ask mode.
      const knownButFiltered = registryGetTool(resolvedName, this.deps.mcp) !== undefined;
      let result: string;
      if (knownButFiltered) {
        // Say what the model CAN do, not what the user can.
        //
        // This used to end with "Switch to a mode that allows writes" — a
        // remedy the model has no way to perform. Traced 2026-09-17 on
        // `vellum task`, which defaults to ask: asked to add a line to
        // README, the model called replace_in_file, was told to switch modes,
        // could not, and called it twice more before the turn died. The
        // instruction is for the person; the model reading it has one useful
        // move, which is to answer with the change instead of making it.
        result =
          `Tool "${resolvedName}" is not available in ${this.deps.mode.id} mode, and you cannot ` +
          `change that from here. Do not call it again this turn. Answer with the change ` +
          `instead — the exact file, the exact lines, and the text to put there — so the ` +
          `user can apply it or re-run in a mode that writes.`;
      } else {
        // Name the tool it probably meant. "Unknown tool" alone is a dead end,
        // and the turn it costs buys nothing.
        const near = suggestToolName(
          resolvedName,
          getAllTools(this.deps.mcp).map((t) => t.definition.name)
        );
        result =
          `Unknown tool: ${tu.name}${tu.name !== resolvedName ? ` (tried alias → ${resolvedName})` : ''}` +
          (near ? `. Did you mean "${near}"?` : '');
      }
      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result,
        isError: true
      });
      return { content: result, isError: true };
    }

    // Boundary validation — reject a call that omits a required argument BEFORE
    // running the tool, with a precise self-correctable message instead of a
    // deep failure inside the tool body (a weaker model omitting `path` /
    // `command` would otherwise hit `String(undefined)`). Only required-field
    // presence is checked; types are left to each tool's own coercion.
    // A key that differs from a required one only by a prefix, where the real
    // field is absent and the supplied one is in no schema, is renamed rather
    // than refused — the same trade the tool-NAME aliases make. Refusing it
    // cost a whole round trip to re-send an argument the model had already
    // written (`result_to_parse` for `result`, measured on an eval run).
    const repaired = repairNearMissFields(tool.definition.input_schema, tu.input);
    if (repaired.renamed.length > 0) {
      tu.input = repaired.input;
      for (const r of repaired.renamed) {
        logger.info(`[tools] ${tu.name}: read "${r.from}" as "${r.to}"`);
      }
    }
    const validationError = validateToolInput(tool.definition.input_schema, tu.input);
    if (validationError) {
      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result: validationError,
        isError: true,
      });
      this.recentResults.push({ fp: fingerprint, isError: true });
      if (this.recentResults.length > 5) this.recentResults.shift();
      return { content: validationError, isError: true };
    }

    // A tool that works in a folder, with no folder bound: adopt the chat's
    // sandbox before running it. The write path did this on its own, but an
    // agent's FIRST move is almost always a read — `list_files` answered "No
    // workspace folder open" and the run was over before it started. A shell
    // command is the same case with a worse failure: unbound, it ran in the
    // directory the app was launched from, so a `git status` meant for a
    // fresh sandbox reported another repository's files.
    if (
      tool &&
      (tool.capability === 'read' || tool.capability === 'write' || tool.capability === 'execute') &&
      !this.deps.workspace.getRoot()
    ) {
      // Adoption is a convenience, never a precondition: a workspace that
      // cannot provide one (a stub, a restricted host) must fall through to
      // the tool's own "no workspace" handling rather than failing the turn.
      try {
        await this.deps.workspace.adoptScratchRoot?.(this.deps.currentChatId);
      } catch {
        /* fall through — the tool reports the missing workspace itself */
      }
    }

    try {
      const ctx: ToolContext = {
        workspace: this.deps.workspace,
        mainWindow: this.deps.mainWindow,
        signal: this.currentAbort?.signal ?? new AbortController().signal,
        requestDiffApproval: (payload) =>
          this.deps.diffQueue.request({ ...payload, sourceChatId: this.deps.currentChatId }),
        terminal: this.deps.terminal,
        emitToolOutput: (chunk) => this.emit({ type: 'tool-output-chunk', id: tu.id, chunk }),
        skillLoader: this.deps.skillLoader?.(),
        lsp: this.deps.lsp,
        // search_code, over the index this session was given. The function
        // is shared with the HTTP tool runner, which allows the same tool and
        // had no way to build one (index/code-search.ts).
        semanticSearch: buildCodeSearch(
          this.deps.vectorStore,
          () => this.deps.indexEmbedder,
          () => this.deps.indexFailure?.() ?? null
        ),
        secrets: this.deps.secrets,
        providerId: this.deps.provider.id,
        subagentManager: this.deps.subagentManager,
        fileStateTracker: this.deps.fileStateTracker,
        sessions: this.deps.sessions,
        currentChatId: this.deps.currentChatId,
        architectureValidator: this.deps.architectureValidator,
        railBrowser: this.deps.railBrowser,
        currentToolUseId: tu.id
      };
      const r = await this.execWithTransientRetry(tool, tu.input, ctx);

      // Notify the rules engine about any file the agent touched so
      // path-scoped rules can activate for subsequent turns.
      if (this.deps.rules) {
        const FILE_TOUCHING_TOOLS = new Set([
          'read_file',
          'write_to_file',
          'replace_in_file',
          'list_files'
        ]);
        if (FILE_TOUCHING_TOOLS.has(tu.name)) {
          const rawPath = tu.input['path'];
          if (typeof rawPath === 'string') {
            try {
              this.deps.rules.markTouched([
                this.deps.workspace.resolvePath(rawPath)
              ]);
            } catch {
              // resolvePath throws when no workspace is open — safe to skip.
            }
          }
        }
      }

      // Bound huge results centrally so the agent's history doesn't balloon
      // past the model's context window after a single `read_file` on a 500 KB
      // log. The full text is saved first and the preview names the file, so
      // the hidden middle is recoverable rather than lost. Tools that own
      // short, structured outputs opt out via TOOL_NO_TRUNCATE.
      let finalContent = r.content;
      if (!TOOL_NO_TRUNCATE.has(resolvedName)) {
        const store = this.deps.toolOutputStore;
        finalContent = store
          ? (await store.bound(r.content, tu.id)).content
          : truncateToolOutput(r.content);
      }

      // Tier 1.5 — the approach, not the arguments.
      //
      // The two tiers above compare inputs byte for byte, so a model that
      // edits its pattern slightly on each retry walks past both. This
      // compares the FAILURE: three in a row of the same shape from the same
      // tool means the approach is wrong, and the advice has to say so — the
      // existing message says "change arguments", which is precisely what the
      // model was already doing when it lost the turn.
      //
      // Advice, not a block. A third failure of the same shape can still be
      // the right call with a genuinely different argument, and refusing to
      // run it would take a working escape route away.
      if (r.isError && r.errorKind !== 'refusal' && r.errorKind !== 'exit') {
        const shape = faultShapeOf(finalContent);
        this.recentFaults.push({ tool: resolvedName, shape });
        if (this.recentFaults.length > 5) this.recentFaults.shift();
        const tail = this.recentFaults.slice(-REPEATED_APPROACH);
        if (
          tail.length === REPEATED_APPROACH &&
          tail.every((f) => f.tool === resolvedName && f.shape === shape)
        ) {
          finalContent +=
            `\n\n[harness] ${resolvedName} has now failed ${REPEATED_APPROACH} times here in the ` +
            `same way. The arguments are not the problem — the approach is. Do something ` +
            `structurally different: another tool, a different entry point, or ask the user. ` +
            `Do not retry this shape again.`;
          logger.info(`[agent] repeated approach — ${resolvedName} failed ${REPEATED_APPROACH}x: ${shape.slice(0, 80)}`);
        }
      }

      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result: finalContent,
        isError: !!r.isError,
        ...(r.errorKind ? { errorKind: r.errorKind } : {}),
        ...(r.display ? { display: r.display } : {}),
      });

      // Persist rich displays (screenshots, diagnostics, search hits) for
      // history replay — content_blocks only carries the canonical provider
      // shape, so without this a reloaded chat falls back to text parsing
      // and every screenshot vanishes.
      if (r.display && this.deps.chatPersistence && this.deps.currentChatId) {
        this.deps.chatPersistence.saveUiMeta(this.deps.currentChatId, 'tool', tu.id, r.display);
      }

      // WHOSE error it was, for anything that reads the archive back. The
      // persisted `tool_result` carries `is_error` and nothing else, so a
      // reader could only ever count errors — and this codebase has twice
      // decided that is the wrong number, in `toolFaultRate` and in
      // `ToolMetricsStore`. An absent field defaults to `fault`, the same
      // reading `ToolResult.errorKind` documents.
      if (r.isError && this.deps.chatPersistence && this.deps.currentChatId) {
        this.deps.chatPersistence.saveToolOutcome(
          this.deps.currentChatId,
          tu.id,
          r.errorKind ?? 'fault'
        );
      }

      // PostToolUse — fire after successful execution.
      void this.deps.hooks?.fire('PostToolUse', {
        name: tu.name,
        input: tu.input,
        result: finalContent,
        isError: !!r.isError,
      });

      // finalContent is what actually reaches the model — after trimming, so
      // this measures the context spent rather than the bytes produced.
      this.deps.toolMetrics?.record(
        this.deps.workspace.getRoot(),
        tu.name,
        Date.now() - toolStartMs,
        !!r.isError,
        finalContent.length,
        this.deps.model,
        // A refusal is the harness's choice and an exit code is the world's
        // answer; only a fault says something about the tool.
        !!r.isError && r.errorKind !== 'refusal' && r.errorKind !== 'exit'
      );

      // And WHAT it failed with, for the faults the harness owns. The rate
      // already reaches the prompt through `hints()`; the shape is the part a
      // model can act on — "execute_command fails 30% here" teaches
      // hesitation, "`&&` is not a chain in this shell" teaches the fix.
      if (r.isError && r.errorKind !== 'refusal' && r.errorKind !== 'exit') {
        this.deps.toolMetrics?.recordFault?.(
          this.deps.workspace.getRoot(),
          tu.name,
          finalContent
        );
      }
      this.turnCalls.total++;
      if (r.isError) this.turnCalls.failed++;

      // Track result for the Tier-1/Tier-2 self-correction guard.
      this.recentResults.push({ fp: fingerprint, isError: !!r.isError });
      if (this.recentResults.length > 5) this.recentResults.shift();

      // Trail of files this turn engaged with, in order. Writes already feed
      // turnTouchedFiles (the turn recap reads it); reads belong here too
      // because reading a file is how a task declares what it is about.
      if (!r.isError && tool && (tool.capability === 'read' || tool.capability === 'write')) {
        for (const rel of touchedPathsFromInput(tu.input as Record<string, unknown>, (raw) => {
          try {
            return repoRelative(this.deps.workspace.getRoot(), this.deps.workspace.resolvePath(raw));
          } catch {
            return null;
          }
        })) {
          // Re-touching moves a file back to the front of the trail.
          const at = this.turnTrail.indexOf(rel);
          if (at !== -1) this.turnTrail.splice(at, 1);
          this.turnTrail.push(rel);
          if (this.turnTrail.length > TRAIL_CAP) this.turnTrail.shift();
        }
      }

      // A successful write-class tool contributes its target to the turn's
      // file list — the input is the only record of what was touched, and the
      // turn recap is built on it.
      if (!r.isError && tool && tool.capability === 'write') {
        for (const rel of touchedPathsFromInput(tu.input as Record<string, unknown>, (raw) => {
          try {
            return repoRelative(this.deps.workspace.getRoot(), this.deps.workspace.resolvePath(raw));
          } catch {
            return null; // outside the workspace — resolvePath already refused it
          }
        })) {
          this.turnTouchedFiles.add(rel);
        }
      }

      if (resolvedName === 'update_plan' && !r.isError) {
        const raw = tu.input['steps'];
        // An empty list is the model clearing its plan: nothing left open.
        if (Array.isArray(raw) && raw.length === 0) this.plan = [];
        else {
          const steps = parsePlanSteps(raw);
          if (steps) this.plan = steps;
        }
        this.planRun = this.runSeq;
      }

      return {
        content: finalContent,
        isError: !!r.isError,
        ...(r.untrustedSource ? { untrustedSource: r.untrustedSource } : {}),
      };
    } catch (err) {
      const result = err instanceof Error ? err.message : String(err);
      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result,
        isError: true
      });

      // PostToolUseFailure — fire when the tool throws.
      void this.deps.hooks?.fire('PostToolUseFailure', {
        name: tu.name,
        input: tu.input,
        error: result
      });

      // Track failure for the Tier-2 self-correction guard.
      this.recentResults.push({ fp: fingerprint, isError: true });
      if (this.recentResults.length > 5) this.recentResults.shift();

      return { content: result, isError: true };
    }
  }
}

/**
 * Build the one-line summary shown in the ToolApprovalOverlay.
 * Specific per-tool so the user sees the actual command, URL, or action
 * rather than a generic JSON dump.
 */
/**
 * Tools that own short, structured output and must never be trimmed — their
 * results are already context-budget-safe. `run_skill` is here because a skill
 * body is an instruction the model has to receive whole; a truncated procedure
 * is worse than none. Everything else funnels through the line-aware
 * truncateToolOutput (../tools/trim-output).
 */
const TOOL_NO_TRUNCATE: Set<string> = new Set([
  'attempt_completion',
  'ask_followup_question',
  'run_skill',
]);

/**
 * Order-stable JSON stringify for tool-call loop fingerprinting. JSON.stringify
 * already emits keys in insertion order, but tool inputs may carry the same
 * fields in different orders depending on how the provider serialised them —
 * sort the keys so {a:1,b:2} and {b:2,a:1} hash identically.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function summariseToolCall(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'Bash':
    case 'PowerShell': {
      const cmd = typeof input.command === 'string' ? input.command : '';
      return `Run: ${cmd.slice(0, 120)}`;
    }
    case 'WebFetch': {
      const url = typeof input.url === 'string' ? input.url : '';
      return `Fetch: ${url}`;
    }
    case 'WebSearch': {
      const query = typeof input.query === 'string' ? input.query : '';
      return `Search: ${query}`;
    }
    case 'execute_command': {
      const cmd = typeof input.command === 'string' ? input.command : '';
      return `Execute: ${cmd.slice(0, 120)}`;
    }
    default: {
      if (isMcpToolName(name)) return `MCP: ${mcpToolLabel(name)}`;
      return name;
    }
  }
}

/**
 * Map ToolCapability to the ToolApprovalRequest capability field.
 * The approval overlay uses this for iconography / colouring.
 */
function toolCapabilityToApprovalCap(
  cap: ToolCapability
): 'read' | 'edit' | 'write' | 'shell' | 'network' | 'interact' | 'mcp-all' {
  switch (cap) {
    case 'read':
    case 'mcp-read':
      return 'read';
    case 'write':
      return 'write';
    case 'execute':
      return 'shell';
    case 'mcp-all':
      return 'mcp-all';
    case 'interact':
      return 'interact';
    case 'subagent':
      return 'shell';
    default:
      return 'shell';
  }
}

/**
 * Map a ToolCapability bucket (from modes.ts) to a ToolCapabilityClass
 * (from shared/types.ts) for permission-engine decisions.
 */
function toolCapabilityToClass(cap: ToolCapability): ToolCapabilityClass {
  switch (cap) {
    case 'read':
    case 'mcp-read':
      return 'read';
    case 'write':
      return 'edit';
    case 'execute':
      return 'execute';
    case 'mcp-all':
      // Treat general MCP tools as execute (conservative).
      return 'execute';
    case 'subagent':
    case 'interact':
    default:
      return 'read';
  }
}

