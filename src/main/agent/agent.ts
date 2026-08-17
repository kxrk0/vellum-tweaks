import type {
  ContentBlock,
  Message,
  Provider,
  StreamChunk,
  ToolDefinition
} from '../providers/types';
import type { Tool, ToolContext, ToolResult, TerminalRunner } from '../tools/types';
import type { ModeConfig } from './modes';
import type { WorkspaceService } from '../workspace/service';
import type { BrowserWindow } from 'electron';
import type { DiffApprovalQueue } from '../diff/queue';
import type { ComposerQueue } from '../composer/queue';
import type { Compactor } from './compactor';
import type { ClaudeMdLoader } from './claudemd-loader';
import type { RulesLoader } from '../rules/loader';
import type { MemoryStore } from '../memory/store';
import type { DiagnosticsBridge } from '../editor/diagnostics-bridge';
import type { ProviderId, VerifyResult, VerifyStage, SelfReviewResult } from '@shared/types';
import {
  SELF_REVIEW_SYSTEM,
  buildSelfReviewPrompt,
  parseFindings,
  blockers,
  buildFixMessage
} from './self-review';
import { touchedPathsFromInput, repoRelative } from './touched-paths';
import { profileForModel, familyForModel } from '../providers/model-profile';
import type { SkillLoader } from '../skills/loader';
import { buildWorkingSet } from './working-set';
import { buildRecap, goalFromHistory, RECAP_EVERY } from './turn-recap';
import { planStallNudge, batchCompletionNote, MAX_PLAN_ADVANCES, type PlanProgress } from './plan-stall';
import { StreamTiming, describeShape, looksBuffered } from './stream-timing';
import { logger } from '../core/logger';
import { parsePlanSteps } from '../tools/plan-tool';
import { buildSystemPrompt } from './prompts/system';
import { appendSteeringInput, steeringDisplayText, type SteeringInput } from './steering';
import { partitionToolBatches } from './tool-batching';
import { buildFileMap } from './prompts/file-map';
import { supports1MContext, CONTEXT_1M_WINDOW } from '../providers/anthropic';
import type { HookManager } from '../hooks/manager';
import type { GitService } from '../git/service';
import type { LspHost } from '../lsp/lsp-host';
import type { ChatPersistence } from '../persistence/chat-store';
import type { EmbeddingProvider } from '../index/embedders/types';
import type { VectorStore } from '../index/vector-store';
import type { SecretStore } from '../secrets';
import type { SubagentManager } from './subagent-manager';
import type { BackgroundManager } from '../background/manager';
import type { MCPManager } from '../mcp/manager';
import type { FileStateTracker } from './file-state-tracker';
import type { DNAScanner } from '../dna/scanner';
import type { SnapshotStore } from '../snapshots/store';
import type { DependencyGraphStore } from '../dependency-graph/store';
import type { ArchitectureValidator } from '../architecture/validator';
import type { GhService } from '../gh/service';
import type { AgentBrowser } from '../browser/agent-browser';
import type { PermissionEngine } from '../permissions/permission-engine';
import type { ToolApprovalQueue } from '../permissions/tool-approval-queue';
import type { ToolCapabilityClass } from '@shared/types';
import type { ToolCapability } from './modes';
import { extractFirstArg } from '../permissions/tool-arg-extractor';
import { TOOL_ALIASES } from './tool-aliases';
import { getTool as registryGetTool } from '../tools/registry';
import { isToolParallelSafe, isToolIdempotent } from '../tools/tool-traits';
import { truncateToolOutput } from '../tools/trim-output';
import type { ToolOutputStore } from '../tools/output-store';
import { validateToolInput } from '../tools/validate-input';
import { isTransientToolError } from '../tools/transient-error';
import { streamWithRetry, MidStreamError, isRetryableProviderError } from '../providers/retry';
import { salvageCompletionLeak } from './completion-leak';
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
      /** Structured render payload — UI-only side-channel, never provider-bound. */
      display?: import('@shared/types').ToolDisplay;
    }
  | { type: 'tool-output-chunk'; id: string; chunk: string }
  | { type: 'turn-end'; stopReason: string; final?: boolean }
  | { type: 'error'; message: string }
  | { type: 'aborted' }
  | { type: 'user-injected'; text: string }
  | { type: 'failover'; provider: string; providerName: string; model: string }
  /** End-of-turn auto-verify outcome — pass AND fail both flow so the UI can
   *  render proof chips on the finished turn, not just failure nags. */
  | { type: 'verify-results'; results: VerifyResult[] }
  | { type: 'self-review'; result: SelfReviewResult };

export interface AgentDeps {
  provider: Provider;
  apiKey: string;
  model: string;
  mode: ModeConfig;
  /** Tools that are active for this mode. */
  tools: Tool[];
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
  /** Local dev-server URLs sniffed from terminal output — the design loop's
   *  "where does the app live" answer. A thunk; refreshed every turn. */
  devServers?: () => string[];
  /** The live preview the user has open (URL + captured console errors) — lets
   *  the agent act on what's on screen. A thunk; refreshed every turn. */
  activePreview?: () => { url: string | null; errors: string[] };
  /** High-churn files from git history ("path (N changes)") — defect-density
   *  risk context for the system prompt. A thunk; cached upstream. */
  churn?: () => string[];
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
  /** Diagnostics bridge — optional; fetches Monaco markers from renderer. */
  diagnostics?: DiagnosticsBridge;
  /** Managed store for tool output that overflows the context budget. When
   *  absent the loop falls back to trimming without saving. */
  toolOutputStore?: ToolOutputStore;
  /** Skill catalogue — backs `run_skill` and the prompt's skill listing.
   *  A getter: the loader boots well after the chat handlers register. */
  skillLoader?: () => SkillLoader | undefined;
  /** Git service — optional; absent when no workspace is open. */
  git?: GitService;
  /** Cheap-model handle for end-of-turn self-review. A thunk so the model is
   *  resolved at review time (keys and provider can change mid-session);
   *  null / absent = the review is skipped, never an error. */
  reviewModel?: () => Promise<{
    fastProvider: Provider;
    fastModel: string;
    fastApiKey: string;
  } | null>;
  /** Language-intelligence facade — routes by extension to tsserver or
   *  any registered standard-LSP server (Pyright / gopls / rust-analyzer / …).
   *  Optional; absent when no server is reachable. */
  lsp?: LspHost;
  /** SQLite-backed chat persistence — optional; absent when not wired in. */
  chatPersistence?: ChatPersistence;
  /** Active chat id — required when chatPersistence is set. */
  currentChatId?: string;
  /** Embedding provider for semantic_search / find_similar_code tools. */
  indexEmbedder?: EmbeddingProvider;
  /** Vector store for semantic_search / find_similar_code tools. */
  vectorStore?: VectorStore;
  /** Secret store — forwarded to tools that need generic key access (e.g. web_search). */
  secrets?: SecretStore;
  /** Subagent manager — present only when multitask mode is active. */
  subagentManager?: SubagentManager;
  /** Background manager — dispatches long-running agent tasks with optional worktree isolation. */
  backgroundManager?: BackgroundManager;
  /** MCP manager — exposes tools from connected MCP servers. */
  mcp?: MCPManager;
  /** File-state tracker — records read/write snapshots per session. */
  fileStateTracker?: FileStateTracker;
  /** DNA scanner — detects project conventions; persists to .vellum/dna.json. */
  dnaScanner?: DNAScanner;
  /** Composer queue — presents multi-file plan overlay before applying changes. */
  composerQueue?: ComposerQueue;
  /** Snapshot store — captures per-turn workspace state for temporal rewind. */
  snapshotStore?: SnapshotStore;
  /** Dependency graph store — import-based codebase map (Phase 23A). */
  dependencyGraph?: DependencyGraphStore;
  /** Tool reliability recorder — feeds workspace-adaptive prompt hints. */
  toolMetrics?: { record(workspaceRoot: string | null, tool: string, durationMs: number, isError: boolean): void };
  /** Adaptive per-workspace tool hints, injected into the system prompt. */
  toolHints?: () => string[];
  /** Architecture validator — evaluates files against .vellum/architecture.yaml rules. */
  architectureValidator?: ArchitectureValidator;
  /** GitHub CLI service — PR operations via the `gh` CLI (Phase 26A). */
  gh?: GhService;
  /** Agent browser — hidden window for selector-based DOM control (Phase 28B). */
  agentBrowser?: AgentBrowser;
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
  /** End-of-turn auto-verify — narrowed VerificationRunner surface. When the
   *  model finishes a turn that wrote files, the agent runs the configured
   *  auto-stages and feeds failures back as a fix-it message. */
  verify?: {
    run(files?: string[], opts?: { stages?: VerifyStage[] }): Promise<VerifyResult[]>;
    getAutoStages(): VerifyStage[];
    runTargetedTests(testFiles: string[]): Promise<VerifyResult | null>;
  };
  /** Provider failover — resolves the configured fallback provider+model+key
   *  at failure time (returns null when unconfigured, unresolvable, or the
   *  same as the current handle). Consulted once per run when a turn dies on
   *  a transient pre-stream error after every retry. */
  failover?: () => Promise<{ provider: Provider; apiKey: string; model: string } | null>;
}

/** Auto-verify fix-it rounds per user message — enough to fix honest slips,
 *  low enough that a stubborn failure can't ping-pong the loop. */
const MAX_AUTO_VERIFY_ATTEMPTS = 2;
/** One self-review round per turn — a second pass on the same diff mostly
 *  re-litigates the first, and the user is the next reviewer either way. */
const MAX_SELF_REVIEW_ROUNDS = 1;

/** Trail entries kept — the working set shows fewer, this bounds the memory. */
const TRAIL_CAP = 40;

/** Auto-continue rounds when a turn is cut off at the output-length limit —
 *  lets a long file finish across a couple of segments without a runaway. */
const MAX_TRUNCATION_CONTINUES = 3;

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
   * Rolling window of recent tool-execute *results* — (fingerprint, isError).
   * Pre-execute check looks at the tail-3 for two patterns:
   *   - All same fp + all isError → Tier 2 HARD stop (sets `stuck`)
   *   - All same fp (no error req) → Tier 1 SOFT block (returns hint, loop continues)
   */
  private recentResults: Array<{ fp: string; isError: boolean }> = [];

  /** Set by executeTool when persistent failure detected. runLoop reads
   *  this after each turn and exits with stopReason 'tool-stuck'. */
  private stuck = false;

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

  /** End-of-turn auto-verify state — armed by a successful edit-class tool,
   *  consumed when the model ends its turn: a failing typecheck is fed back
   *  as a fix-it message and the loop extends (bounded by the attempt cap
   *  so a stubborn failure can't ping-pong forever). */
  private wroteFilesThisRun = false;
  /** Repo-relative paths written this run — feeds targeted test verify. */
  private turnTouchedFiles = new Set<string>();
  private autoVerifyAttempts = 0;
  private selfReviewRounds = 0;
  /** Latest plan this turn wrote (via update_plan) and whether any real work
   *  followed it — the plan-stall guard's two inputs. */
  /** Ordered trail of files this turn read or wrote — feeds the working set. */
  private turnTrail: string[] = [];
  private turnPlan: PlanProgress | null = null;
  private workedSincePlan = false;
  private planStallNudges = 0;
  /** Workspace root this turn started in. Every agent instance shares ONE
   *  WorkspaceService, so binding another project mid-run silently moves the
   *  ground under a running turn — its next write would land in the new repo.
   *  The turn refuses to continue instead. */
  private turnRoot: string | null = null;
  private maxTokensContinues = 0;

  /** Per-turn signals read by runLoop to detect a reasoning-model dead-end:
   *  the turn streamed a thinking block but produced no visible text and no
   *  tool call (gpt-oss / OSS reasoning models sometimes dump the whole
   *  response into the analysis channel, then stop). */
  private lastTurnVisibleOutput = false;
  private lastTurnHadThinking = false;
  private emptyTurnRetries = 0;

  /** One failover per run — a fallback that also fails surfaces its error. */
  private failoverDone = false;

  constructor(private deps: AgentDeps) {}

  /** Subscribe to agent events. Returns unsubscribe fn. */
  on(fn: (e: AgentEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: AgentEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* listener errors don't break the loop */
      }
    }
  }

  /** Replace deps mid-session — used when the user changes mode or model. */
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
  /** The plan this turn wrote, if any. An accessor rather than a field read
   *  because runLoop's own reset assignment narrows the field for the whole
   *  function body. */
  private currentPlan(): PlanProgress | null {
    return this.turnPlan;
  }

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
    this.deps.fileStateTracker?.clear();
    this.recentResults = [];
    this.stuck = false;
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
    // throw away the larger window the user paid for).
    if (
      this.deps.provider.id === 'anthropic' &&
      this.deps.anthropic1M?.() &&
      supports1MContext(this.deps.model)
    ) {
      return CONTEXT_1M_WINDOW;
    }
    const meta = this.deps.provider.models.find((m) => m.id === this.deps.model);
    return meta?.contextWindow ?? 128_000;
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
  async sendMessage(userText: string): Promise<void> {
    this.captureCheckpoint();
    this.history.push({ role: 'user', content: userText });
    if (this.deps.chatPersistence && this.deps.currentChatId) {
      this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', userText);
    }
    this.emit({ type: 'turn-started' });
    this.turnInFlight = true;
    try {
      const stopReason = await this.runLoop();
      // mayNudgeAfter is deliberately optimistic, so a turn it held open can
      // reach here still streaming when no nudge actually came. Idempotent:
      // a turn already finalised keeps its endedAt.
      this.emit({ type: 'turn-end', stopReason, final: true });
      void this.deps.hooks?.fire('Stop', { stopReason });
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
      // mayNudgeAfter is deliberately optimistic, so a turn it held open can
      // reach here still streaming when no nudge actually came. Idempotent:
      // a turn already finalised keeps its endedAt.
      this.emit({ type: 'turn-end', stopReason, final: true });
      void this.deps.hooks?.fire('Stop', { stopReason });
    } finally {
      this.turnInFlight = false;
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

  private async runLoop(): Promise<string> {
    // Each iteration is one round-trip with the model. We keep going as
    // long as the model returns stop_reason 'tool_use' — that means it
    // wants to call tools. Once we get 'end_turn' (or an error) we exit.
    // Cap at 50 iterations: a real multi-file refactor / investigation
    // routinely makes 30+ tool calls, and stopping at 25 cut the agent off
    // mid-task. The REAL guards against runaway are the 15-min wall-clock
    // watchdog, the stuck-detector (3 identical failures), spend limits, and
    // auto-compaction — none of which this cap relaxes; it's just a runaway
    // backstop for a broken model that never returns end_turn.
    const MAX_ITER = 50;
    // Wall-clock watchdog. A hung tool (network call without timeout,
    // a stuck PTY, a misbehaving MCP server) can pin the loop forever.
    // Bound total runtime at 15 minutes; abort + surface the cause so
    // the user knows what happened.
    const MAX_WALLCLOCK_MS = 15 * 60 * 1000;
    const loopStart = Date.now();
    this.stuck = false;
    this.abortRequested = false;
    this.emptyTurnRetries = 0;
    this.wroteFilesThisRun = false;
    this.turnTouchedFiles.clear();
    this.autoVerifyAttempts = 0;
    this.selfReviewRounds = 0;
    this.turnTrail = [];
    this.turnPlan = null;
    this.workedSincePlan = false;
    this.planStallNudges = 0;
    this.turnRoot = this.deps.workspace.getRoot();
    this.maxTokensContinues = 0;
    this.failoverDone = false;
    // Cap reasoning-model dead-end nudges so a model that *only* ever reasons
    // can't spin the loop forever.
    const MAX_EMPTY_RETRIES = 2;
    for (let iter = 0; iter < MAX_ITER; iter++) {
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
        // Read through the accessor: the loop's own reset assignment narrows
        // the field to null for the rest of this function body.
        const plan = this.currentPlan();
        const recap = buildRecap({
          iteration: iter,
          goal: goalFromHistory(this.history),
          filesWritten: [...this.turnTouchedFiles],
          trail: this.turnTrail,
          plan: plan
            ? {
                total: plan.total,
                completed: plan.completed,
                ...(plan.nextStep ? { nextStep: plan.nextStep } : {})
              }
            : undefined,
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

      // Broadcast live token usage to the Inspector after every turn.
      this.deps.compactor?.broadcastUsage();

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
          continue;
        }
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

      // Auto-compact fires before the next iteration when context is full.
      // We only compact between turns (never mid-stream) and skip if the
      // stop reason signals we're done looping anyway.
      // Tier-1 first: an LLM-free prune of stale tool bodies often keeps the
      // fill under the summarisation threshold entirely.
      if (stopReason === 'tool_use') {
        try { this.deps.compactor?.maybePrunePass?.(); } catch { /* best-effort */ }
      }
      if (stopReason === 'tool_use' && this.deps.compactor?.shouldAutoCompact()) {
        try {
          await this.deps.compactor.compact({ reason: 'auto', threshold: 0.75 });
        } catch {
          // Non-fatal — log but don't kill the agent loop.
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
          this.history.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text:
                  'Continue. Output your actual response now — write the answer as ' +
                  'normal text, or call the tool you described. Do not put it in ' +
                  'your reasoning.'
              }
            ]
          });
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
            stopReason === 'stop_sequence')
        ) {
          continue;
        }

        // End-of-turn auto-verify: the model wrote files and now claims to be
        // done — run the configured auto-stages (typecheck by default) before
        // letting that stand. A failure goes back as a fix-it message and the
        // loop extends; the attempt cap stops a stubborn failure from
        // ping-ponging. Runs only when the Verify feature is enabled (runner
        // returns [] otherwise).
        if (
          stopReason === 'end_turn' &&
          this.wroteFilesThisRun &&
          this.deps.verify &&
          this.autoVerifyAttempts < MAX_AUTO_VERIFY_ATTEMPTS &&
          !this.abortRequested
        ) {
          this.wroteFilesThisRun = false;
          const failure = await this.runAutoVerify();
          if (failure) {
            this.autoVerifyAttempts++;
            appendSteeringInput(this.history, failure);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', failure);
            }
            continue;
          }
        }

        // Plan stall: the model laid out a plan and stopped without doing any
        // of it. Checked before self-review — there is no diff to review yet.
        if (
          stopReason === 'end_turn' &&
          this.planStallNudges < MAX_PLAN_ADVANCES &&
          !this.abortRequested
        ) {
          const nudge = planStallNudge(this.turnPlan, this.workedSincePlan);
          if (nudge) {
            this.planStallNudges++;
            appendSteeringInput(this.history, nudge);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
            }
            continue;
          }
        }

        // Self-review: compiling is not the same as correct. Once the code
        // passes its own gates, a cheap reviewer reads the turn's diff and
        // the agent fixes what it finds before the user ever sees it.
        if (
          stopReason === 'end_turn' &&
          this.turnTouchedFiles.size > 0 &&
          this.selfReviewRounds < MAX_SELF_REVIEW_ROUNDS &&
          !this.abortRequested
        ) {
          this.selfReviewRounds++;
          const fix = await this.runSelfReview();
          if (fix) {
            appendSteeringInput(this.history, fix);
            if (this.deps.chatPersistence && this.deps.currentChatId) {
              this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', fix);
            }
            continue;
          }
        }

        // Output cut off at the length limit (not a tool call, no steering
        // waiting) — nudge the model to finish where it left off instead of
        // leaving a half-written file. Bounded so a model that keeps maxing
        // out can't loop forever.
        if (
          stopReason === 'max_tokens' &&
          this.maxTokensContinues < MAX_TRUNCATION_CONTINUES &&
          !this.abortRequested
        ) {
          this.maxTokensContinues++;
          const nudge =
            'Your previous message was cut off at the output length limit. ' +
            'Continue exactly where you left off — do not repeat anything you already wrote.';
          appendSteeringInput(this.history, nudge);
          if (this.deps.chatPersistence && this.deps.currentChatId) {
            this.deps.chatPersistence.appendMessage(this.deps.currentChatId, 'user', nudge);
          }
          continue;
        }

        return stopReason;
      }
    }
    this.emit({
      type: 'error',
      message:
        'Hit the 50-step limit for one message. Stopping to avoid a runaway loop — ' +
        'send "continue" to keep going, or break the task into smaller steps.'
    });
    return 'max_iter';
  }

  /**
   * Review the turn's own diff with the cheap model. Returns a fix-it message
   * when blockers were found, null otherwise. Every failure path returns null:
   * a review that cannot run must never hold up the turn.
   */
  private async runSelfReview(): Promise<string | null> {
    const emitSkipped = (): void => this.emit({ type: 'self-review', result: { findings: [], skipped: true } });
    try {
      const resolveModel = this.deps.reviewModel;
      const root = this.deps.workspace.getRoot();
      if (!resolveModel || !this.deps.git || !root) return null;

      const files = [...this.turnTouchedFiles];
      const diff = await this.deps.git.for(root).diff(['HEAD', '--', ...files]);
      if (!diff.trim()) return null;

      const fast = await resolveModel();
      if (!fast) {
        emitSkipped();
        return null;
      }

      const stream = streamWithRetry(() =>
        fast.fastProvider.stream(
          {
            model: fast.fastModel,
            system: SELF_REVIEW_SYSTEM,
            messages: [{ role: 'user', content: buildSelfReviewPrompt(diff) }],
            tools: [],
            toolChoice: { type: 'none' },
            maxTokens: 700
          },
          fast.fastApiKey
        )
      );
      const parts: string[] = [];
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') parts.push(chunk.text);
      }
      const result: SelfReviewResult = { findings: parseFindings(parts.join('')) };
      this.emit({ type: 'self-review', result });
      if (this.deps.chatPersistence && this.deps.currentChatId) {
        const row = this.deps.chatPersistence.countAssistantRows(this.deps.currentChatId) - 1;
        if (row >= 0) {
          this.deps.chatPersistence.saveUiMeta(this.deps.currentChatId, 'turn', `${row}:review`, result);
        }
      }
      return blockers(result).length > 0 ? buildFixMessage(result) : null;
    } catch {
      emitSkipped();
      return null;
    }
  }

  /**
   * Narrow the configured auto-verify stages to the ones that mean something
   * here: the project must be set up for the stage, and the turn must have
   * touched files it applies to.
   */
  private async applicableAutoStages(stages: VerifyStage[]): Promise<VerifyStage[]> {
    const root = this.deps.workspace.getRoot();
    // No folder bound — a write went to scratch and there is no project to
    // verify against.
    if (!root) return [];
    const { applicableStages } = await import('../verify/applicability');
    const { existsSync, readFileSync } = await import('node:fs');
    const pathMod = await import('node:path');
    const has = (name: string): boolean => existsSync(pathMod.join(root, name));
    let hasTestScript = false;
    try {
      const pkg = JSON.parse(readFileSync(pathMod.join(root, 'package.json'), 'utf8')) as {
        scripts?: Record<string, unknown>;
      };
      hasTestScript = typeof pkg.scripts?.['test'] === 'string';
    } catch {
      hasTestScript = false;
    }
    return applicableStages(stages, {
      hasTsConfig: has('tsconfig.json'),
      hasEslintConfig: [
        'eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts',
        '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc',
      ].some(has),
      hasTestScript,
      touched: [...this.turnTouchedFiles],
    });
  }

  /** Run the configured auto-verify stages (typecheck by default; the user
   *  can opt into lint/tests for a real fix loop). Returns a fix-it message on
   *  the first genuine failure; null on pass, skip, no configured stages,
   *  disabled runner, or infrastructure error (verification breaking must
   *  never break the agent loop). */
  /**
   * Whether runLoop may still steer the model after this stop reason.
   *
   * An `end_turn` is not the end of the turn: auto-verify, the plan-stall
   * nudge and self-review all run afterwards and any of them can put the
   * model back to work. The renderer closes a turn on `final: true` and opens
   * a fresh one at the next `message-start`, so declaring the turn final here
   * and then continuing produced a SECOND "Worked" block — with the model
   * writing its whole summary over again inside it.
   *
   * Deliberately optimistic: it answers "could a nudge come", not "will one".
   * A wrong `true` leaves the turn open a moment longer until runLoop's own
   * close; a wrong `false` splits the turn in two, which is the failure this
   * exists to prevent.
   */
  private mayNudgeAfter(stopReason: string): boolean {
    if (stopReason !== 'end_turn' || this.abortRequested) return false;
    const verifyPossible =
      this.wroteFilesThisRun &&
      !!this.deps.verify &&
      this.autoVerifyAttempts < MAX_AUTO_VERIFY_ATTEMPTS;
    const planPossible =
      this.planStallNudges < MAX_PLAN_ADVANCES &&
      planStallNudge(this.turnPlan, this.workedSincePlan) !== null;
    const reviewPossible =
      this.turnTouchedFiles.size > 0 && this.selfReviewRounds < MAX_SELF_REVIEW_ROUNDS;
    return verifyPossible || planPossible || reviewPossible;
  }

  private async runAutoVerify(): Promise<string | null> {
    try {
      const configured = this.deps.verify!.getAutoStages();
      if (configured.length === 0) return null;
      // Only stages this workspace is actually set up for. Running `tsc` after
      // a Python edit in a folder with no tsconfig produced a red ✕ chip and a
      // "[auto-verify] the typecheck failed — fix these before finishing"
      // message, and the agent burned a turn explaining that TypeScript was
      // never involved.
      const stages = await this.applicableAutoStages(configured);
      if (stages.length === 0) return null;
      const results = await this.deps.verify!.run(undefined, { stages });
      // Targeted tests — run the seconds-long slice of tests that import the
      // files this turn touched. Only when the full tests stage is not part
      // of the auto run (no double execution); null = not applicable (no
      // runner / stage disabled / nothing mapped).
      if (!stages.includes('tests') && this.turnTouchedFiles.size > 0) {
        try {
          const { findTargetedTests } = await import('../verify/targeted');
          const { existsSync } = await import('node:fs');
          const pathMod = await import('node:path');
          const root = this.deps.workspace.getRoot();
          if (root) {
            const targets = findTargetedTests([...this.turnTouchedFiles], {
              dependents: (p) => this.deps.dependencyGraph?.dependents(p) ?? [],
              fileExists: (p) => existsSync(pathMod.join(root, p)),
            });
            if (targets.length > 0) {
              const targeted = await this.deps.verify!.runTargetedTests(targets);
              if (targeted) results.push(targeted);
            }
          }
        } catch { /* targeted verify is best-effort */ }
      }
      // Proof chips: the UI hears about every outcome, pass included — an
      // edit that verified clean should LOOK verified, not just not-nagged.
      this.emit({ type: 'verify-results', results });
      // Pin the chips to the assistant row they verified (the latest one)
      // so a reloaded session shows them on the same turn. Keyed by row
      // ordinal; INSERT OR REPLACE keeps only the newest round per turn.
      if (this.deps.chatPersistence && this.deps.currentChatId) {
        const row = this.deps.chatPersistence.countAssistantRows(this.deps.currentChatId) - 1;
        if (row >= 0) {
          this.deps.chatPersistence.saveUiMeta(this.deps.currentChatId, 'turn', String(row), results);
        }
      }
      const failed = results.find((r) => r.status === 'fail');
      if (!failed) return null;
      const count =
        failed.errorCount != null
          ? `${failed.errorCount} error${failed.errorCount === 1 ? '' : 's'}`
          : 'errors';
      const stageLabel: Record<VerifyStage, string> = {
        typecheck: 'typecheck',
        lint: 'lint',
        tests: 'tests',
        custom: 'the custom check',
      };
      const output = (failed.output ?? '').slice(0, 4000);
      return (
        `[auto-verify] The ${stageLabel[failed.stage]} failed after your edits (${count}). ` +
        `Fix these before finishing:\n\n${output}`
      );
    } catch {
      return null;
    }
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
    const mcpTools = this.deps.mcp ? this.deps.mcp.listTools().map((meta) => ({
      capability: (meta.readOnlyHint ? 'mcp-read' : 'mcp-all') as ToolCapability,
      destructive: !meta.readOnlyHint && meta.destructiveHint === true,
      parallelSafe: meta.readOnlyHint === true,
      idempotent: meta.readOnlyHint === true || meta.idempotentHint === true,
      definition: {
        name: `mcp.${meta.serverName}.${meta.toolName}`,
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
    const effectiveTools = [...this.deps.tools, ...mcpTools];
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

    // Workspace map — getAllFiles is cached (24h + watcher invalidation), so
    // this is a pure-CPU summarise on all but the first turn.
    const fileMap = workspaceRoot
      ? await this.deps.workspace
          .getAllFiles()
          .then((files) => buildFileMap(files.map((f) => f.path)) || undefined)
          .catch(() => undefined)
      : undefined;

    let system = buildSystemPrompt({
      mode: this.deps.mode,
      family: familyForModel(this.deps.provider.id, this.deps.model),
      workspaceRoot: workspaceRoot ?? undefined,
      skills: this.deps.skillLoader?.()?.list().map((s) => ({
        id: s.id,
        description: s.description || s.name,
      })),
      workingSet: buildWorkingSet(this.turnTrail, {
        dependents: (p) => this.deps.dependencyGraph?.dependents(p) ?? [],
      }),
      tightContext: profile.tier === 'compact',
      claudemd: this.deps.claudemd?.getCached(),
      rules: this.deps.rules?.active(),
      memoryDigest: this.memoryDigest || undefined,
      dna: dna ?? undefined,
      taste,
      devServers: this.deps.devServers?.(),
      activePreview: this.deps.activePreview?.(),
      coreFiles: this.deps.coreFiles?.(),
      toolHints: this.deps.toolHints?.(),
      churn: this.deps.churn?.(),
      fileMap,
    });

    // Plan mode — append hard directive so the model does not attempt to call
    // write or shell tools even if they appear in the tool list.
    if (this.deps.permissionEngine?.getMode() === 'plan') {
      system += '\n\n---\nPLAN MODE ACTIVE. Do NOT use any write or shell tools (Edit, Write, Bash, MCP execute, etc.). Produce a plan describing what you would do, then await user approval to switch out of plan mode.';
    }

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
    let auditInputTokens: number | undefined;
    let auditOutputTokens: number | undefined;
    let redactionCount = 0;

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
      let outboundMessages = this.history;
      if (this.deps.privacy) {
        const p = this.deps.privacy.get();
        if (p.redactSecrets || p.redactPii || p.redactFilePaths) {
          const rSys = this.deps.privacy.redactPrompt(system);
          const rMsgs = this.deps.privacy.redactInputObject(this.history);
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
            // effort deliberately omitted — reasoning budgets stay on the
            // provider's own default until per-model agreements exist.
            signal: this.currentAbort!.signal
          },
          this.deps.apiKey
        ),
        { signal: this.currentAbort.signal }
      );

      let lastStopReason = 'end_turn';

      this.steerAborted = false;
      this.streamPhase = true;
      const timing = new StreamTiming(Date.now());
      armIdleWatchdog();
      for await (const chunk of stream) {
        armIdleWatchdog();
        if (chunk.type === 'text-delta') timing.text(chunk.text.length);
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
          if (chunk.usage.inputTokens > 0) auditInputTokens = chunk.usage.inputTokens;
          auditOutputTokens = chunk.usage.outputTokens;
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
      // starting at the wrong end.
      const shape = timing.shape();
      if (shape) {
        const line = `stream ${this.deps.model}: ${describeShape(shape)}`;
        if (looksBuffered(shape)) logger.warn(`${line} — arrived buffered, not streamed`);
        else logger.info(line);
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
          textParts.length = 0;
          if (salvage.rebuilt) textParts.push(salvage.rebuilt);
          this.emit({ type: 'text-replace-tail', find: salvage.find, replace: salvage.replace });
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

      // The loop runs again only when the model asked for NON-terminal tools;
      // every other case (final answer, terminal tool like attempt_completion /
      // ask_followup_question, or no tools) finalises this assistant turn. The
      // renderer keeps non-final turns open and groups every iteration into one
      // activity block, so this flag must mirror the loop's real continuation.
      const signedOff = toolUses.some((tu) => tu.name === 'attempt_completion');
      const awaitingUser = toolUses.some((tu) => tu.name === 'ask_followup_question');
      // What runLoop will act on, which is not the raw stop reason: a turn
      // that called attempt_completion is returned as 'end_turn' however it
      // actually stopped, and 'end_turn' is exactly what the nudge checks
      // below key on.
      const effectiveStop = signedOff ? 'end_turn' : lastStopReason;
      const willContinue =
        (lastStopReason === 'tool_use' && toolUses.length > 0 && !signedOff && !awaitingUser) ||
        (!awaitingUser && this.mayNudgeAfter(effectiveStop));
      this.emit({ type: 'turn-end', stopReason: lastStopReason, final: !willContinue });

      // Fire-and-forget audit record — never blocks the agent loop.
      if (this.deps.auditLog) {
        const lastUserMsg = [...this.history].reverse().find((m) => m.role === 'user');
        const promptText = lastUserMsg ? JSON.stringify(lastUserMsg.content) : '';
        void this.deps.auditLog.record({
          ts: auditTs,
          provider: this.deps.provider.id,
          model: this.deps.model,
          chatId: this.deps.currentChatId,
          inputTokens: auditInputTokens,
          outputTokens: auditOutputTokens,
          redactionCount,
          promptSha256: LLMAuditLog.hashPrompt(promptText),
          durationMs: Date.now() - auditTs,
          status: 'success',
        });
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
        for (const batch of batches) {
          // Seeing-agent channel: a tool that returned images (take_screenshot)
          // packs them into the tool_result as canonical image blocks so a
          // vision model actually SEES the rendered page. Text-only providers
          // drop the image blocks in their own translation layer.
          const toResultBlock = (
            tu: { id: string },
            result: { content: string; isError?: boolean; images?: Array<{ mediaType: string; base64: string }> },
          ): ContentBlock => ({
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
          });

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
        this.emit({
          type: 'error',
          message:
            `Stopped — model stopped responding (no stream data for ${Math.round(STREAM_IDLE_MS / 1000)}s). ` +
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
        return 'mid-stream-drop';
      }
      // Provider failover — a transient error (429/5xx/network) survived every
      // retry and the stream never started (MidStreamError means output already
      // began; failing over there would duplicate it). Swap to the configured
      // fallback handle once per run and re-stream this same turn.
      if (
        !this.failoverDone &&
        this.deps.failover &&
        !(err instanceof MidStreamError) &&
        isRetryableProviderError(err)
      ) {
        const fb = await this.deps.failover().catch(() => null);
        if (fb) {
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
          return 'failover-retry';
        }
      }
      // Fire-and-forget audit record for failed turns.
      if (this.deps.auditLog) {
        const lastUserMsg = [...this.history].reverse().find((m) => m.role === 'user');
        const promptText = lastUserMsg ? JSON.stringify(lastUserMsg.content) : '';
        void this.deps.auditLog.record({
          ts: auditTs,
          provider: this.deps.provider.id,
          model: this.deps.model,
          chatId: this.deps.currentChatId,
          redactionCount,
          promptSha256: LLMAuditLog.hashPrompt(promptText),
          durationMs: Date.now() - auditTs,
          status: 'error',
          errorKind: classifyProviderError(err),
        });
      }
      this.emit({
        type: 'error',
        message: formatProviderError(err, this.deps.provider.displayName, this.deps.model)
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
        // Patch the recorded tool_use with the parsed final input.
        const tu = bufs.toolUses.find((t) => t.id === chunk.id);
        if (tu) tu.input = chunk.finalInput;
        this.emit({
          type: 'tool-use-stop',
          id: chunk.id,
          finalInput: chunk.finalInput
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
    if (resolvedName.startsWith('mcp.') && this.deps.mcp) {
      const parts = resolvedName.split('.');
      const serverName = parts[1];
      const toolName = parts.slice(2).join('.');
      if (!serverName || !toolName) return false;
      const meta = this.deps.mcp
        .listTools()
        .find((m) => m.serverName === serverName && m.toolName === toolName);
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

  private async executeTool(tu: {
    id: string;
    name: string;
    input: Record<string, unknown>;
  }): Promise<{ content: string; isError: boolean }> {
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

    // Unparseable arguments that even the JSON-repair pass refused — tell
    // the model exactly what went wrong instead of letting the tool throw a
    // misleading "missing required field" error. new_task is exempt: it
    // parses __invalidJson itself (parallel dispatches arrive as
    // concatenated JSON objects by design).
    if ('__invalidJson' in tu.input && resolvedName !== 'new_task') {
      const raw = String(tu.input['__invalidJson']).slice(0, 500);
      return {
        content:
          `Your arguments for "${resolvedName}" were not valid JSON and could not be repaired. ` +
          `Re-issue the tool call with a single well-formed JSON object. Received: ${raw}`,
        isError: true,
      };
    }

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
        this.emit({ type: 'tool-execute-start', id: tu.id, name: tu.name, input: tu.input });
        this.emit({ type: 'tool-execute-end', id: tu.id, name: tu.name, result: msg, isError: true });
        this.recentResults.push({ fp: fingerprint, isError: true });
        if (this.recentResults.length > 5) this.recentResults.shift();
        return { content: msg, isError: true };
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
        this.emit({ type: 'tool-execute-start', id: tu.id, name: tu.name, input: tu.input });
        this.emit({ type: 'tool-execute-end', id: tu.id, name: tu.name, result: msg, isError: true });
        this.recentResults.push({ fp: fingerprint, isError: true });
        if (this.recentResults.length > 5) this.recentResults.shift();
        return { content: msg, isError: true };
      }
    }

    const tool = this.deps.tools.find((t) => t.definition.name === resolvedName) ??
      (resolvedName.startsWith('mcp.') && this.deps.mcp
        ? (() => {
            // mcp.<serverName>.<toolName>
            const parts = resolvedName.split('.');
            const serverName = parts[1];
            const toolName = parts.slice(2).join('.');
            if (!serverName || !toolName) return undefined;
            const mgr = this.deps.mcp!;
            // Classification mirrors the singleTurn MCP wrap — annotations
            // (readOnlyHint / destructiveHint / idempotentHint) when the
            // server declares them, conservative defaults otherwise.
            const meta = mgr
              .listTools()
              .find((m) => m.serverName === serverName && m.toolName === toolName);
            return {
              capability: (meta?.readOnlyHint ? 'mcp-read' : 'mcp-all') as ToolCapability,
              destructive: !meta?.readOnlyHint && meta?.destructiveHint === true,
              parallelSafe: meta?.readOnlyHint === true,
              idempotent: meta?.readOnlyHint === true || meta?.idempotentHint === true,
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
      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result: reason,
        isError: true
      });
      return { content: reason, isError: true };
    }

    // Permission engine check — runs after hook check, before tool execution.
    if (this.deps.permissionEngine && tool) {
      const capClass = toolCapabilityToClass(tool.capability);
      // Use the canonical (alias-resolved) name for permission decisions so a
      // deny rule keyed to `Bash` still blocks a call the model emitted as
      // `execute_command`. extractFirstArg + decideForTool must agree on name.
      const firstArg = extractFirstArg(resolvedName, tu.input);
      const decision = this.deps.permissionEngine.decideForTool(resolvedName, firstArg, capClass, tu.input);

      if (decision.outcome === 'deny') {
        const reason = decision.reason ?? `Tool "${tu.name}" is not allowed in the current permission mode.`;
        this.emit({
          type: 'tool-execute-end',
          id: tu.id,
          name: tu.name,
          result: reason,
          isError: true
        });
        return { content: reason, isError: true };
      }

      if (decision.outcome === 'ask' && this.deps.toolApprovalQueue) {
        const approvalDecision = await this.deps.toolApprovalQueue.request({
          toolName: tu.name,
          summary: summariseToolCall(tu.name, tu.input),
          details: JSON.stringify(tu.input ?? {}, null, 2),
          destructive: tool.destructive ?? false,
          capability: toolCapabilityToApprovalCap(tool.capability),
        });

        if (approvalDecision.decision === 'deny') {
          const reason = `User denied "${tu.name}".`;
          this.emit({
            type: 'tool-execute-end',
            id: tu.id,
            name: tu.name,
            result: reason,
            isError: true
          });
          return { content: reason, isError: true };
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
      const result = knownButFiltered
        ? `Tool "${resolvedName}" is not available in the current mode (${this.deps.mode.id}). Switch to a mode that allows ${tool === undefined ? 'writes/execution' : 'this capability'}.`
        : `Unknown tool: ${tu.name}${tu.name !== resolvedName ? ` (tried alias → ${resolvedName})` : ''}`;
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

    // A file tool with no folder bound: adopt the default working folder
    // before running it. The write path did this on its own, but an agent's
    // FIRST move is almost always a read — `list_files` answered "No workspace
    // folder open" and the run was over before it started.
    if (
      tool &&
      (tool.capability === 'read' || tool.capability === 'write') &&
      !this.deps.workspace.getRoot()
    ) {
      // Adoption is a convenience, never a precondition: a workspace that
      // cannot provide one (a stub, a restricted host) must fall through to
      // the tool's own "no workspace" handling rather than failing the turn.
      try {
        await this.deps.workspace.adoptScratchRoot?.();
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
        compactor: this.deps.compactor,
        memory: this.deps.memory,
        diagnostics: this.deps.diagnostics,
        skillLoader: this.deps.skillLoader?.(),
        git: this.deps.git,
        lsp: this.deps.lsp,
        indexEmbedder: this.deps.indexEmbedder,
        vectorStore: this.deps.vectorStore,
        secrets: this.deps.secrets,
        subagentManager: this.deps.subagentManager,
        mcpManager: this.deps.mcp,
        backgroundManager: this.deps.backgroundManager,
        fileStateTracker: this.deps.fileStateTracker,
        dnaScanner: this.deps.dnaScanner,
        composerQueue: this.deps.composerQueue,
        snapshotStore: this.deps.snapshotStore,
        chatPersistence: this.deps.chatPersistence,
        currentChatId: this.deps.currentChatId,
        dependencyGraph: this.deps.dependencyGraph,
        architectureValidator: this.deps.architectureValidator,
        gh: this.deps.gh,
        agentBrowser: this.deps.agentBrowser,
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

      this.emit({
        type: 'tool-execute-end',
        id: tu.id,
        name: tu.name,
        result: finalContent,
        isError: !!r.isError,
        ...(r.display ? { display: r.display } : {}),
      });

      // Persist rich displays (screenshots, diagnostics, search hits) for
      // history replay — content_blocks only carries the canonical provider
      // shape, so without this a reloaded chat falls back to text parsing
      // and every screenshot vanishes.
      if (r.display && this.deps.chatPersistence && this.deps.currentChatId) {
        this.deps.chatPersistence.saveUiMeta(this.deps.currentChatId, 'tool', tu.id, r.display);
      }

      // PostToolUse — fire after successful execution.
      void this.deps.hooks?.fire('PostToolUse', {
        name: tu.name,
        input: tu.input,
        result: finalContent,
        isError: !!r.isError,
      });

      this.deps.toolMetrics?.record(this.deps.workspace.getRoot(), tu.name, Date.now() - toolStartMs, !!r.isError);
      // Track result for the Tier-1/Tier-2 self-correction guard.
      this.recentResults.push({ fp: fingerprint, isError: !!r.isError });
      if (this.recentResults.length > 5) this.recentResults.shift();

      // Trail of files this turn engaged with, in order. Writes already feed
      // turnTouchedFiles (targeted verify, self-review); reads belong here too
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

      // Plan bookkeeping: remember the plan this turn wrote, and whether any
      // real work followed it. A plan written and then abandoned is the stall
      // the end-of-turn guard catches.
      if (!r.isError && tu.name === 'update_plan') {
        const steps = parsePlanSteps((tu.input as Record<string, unknown>)['steps']);
        const nextOpen = steps?.find((s) => s.status !== 'completed');
        const completed = steps?.filter((s) => s.status === 'completed').length ?? 0;
        // Several steps closing at once means the plan was kept as a private
        // checklist and published at the end — right on the final call, and
        // uninformative for the whole run the user was watching it.
        const batched = batchCompletionNote(this.turnPlan?.completed ?? null, completed);
        if (batched) r.content += batched;
        this.turnPlan = steps
          ? {
              total: steps.length,
              completed,
              inProgress: steps.filter((s) => s.status === 'in_progress').length,
              ...(nextOpen ? { nextStep: nextOpen.title } : {})
            }
          : null;
        this.workedSincePlan = false;
      } else if (!r.isError && tool && (tool.capability === 'write' || tool.capability === 'execute')) {
        this.workedSincePlan = true;
      }

      // A successful write-class tool arms the end-of-turn auto-verify and
      // contributes its target to the turn's file list — the input is the only
      // record of what was touched, and both targeted tests and self-review
      // are built on that list.
      if (!r.isError && tool && tool.capability === 'write') {
        this.wroteFilesThisRun = true;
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

      return { content: finalContent, isError: !!r.isError };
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
  'update_plan',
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
      if (name.startsWith('mcp.')) {
        const parts = name.split('.');
        const toolPart = parts.slice(2).join('.');
        return `MCP: ${toolPart || name}`;
      }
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
    case 'log-only':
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
    case 'log-only':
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

/**
 * Best-effort error formatter for SDK exceptions. OpenAI's APIError
 * carries `status` and an `error.message` from the upstream provider;
 * Anthropic's APIError is similar. We extract enough to give the user
 * a sensible chat-bubble display and bail to the raw message otherwise.
 */
function formatProviderError(err: unknown, providerLabel: string, model: string): string {
  // Mid-stream failures arrive wrapped — unwrap so the status-based actionable
  // copy (401/404/429/5xx) fires on the real cause instead of the generic
  // fallback (MidStreamError carries the message but not .status/.response).
  if (err instanceof MidStreamError) err = err.cause;
  if (!(err instanceof Error)) {
    return `${providerLabel} (${model}): ${String(err)}`;
  }
  const e = err as Error & {
    status?: number;
    error?: { message?: string };
    response?: { status?: number };
  };
  const status = e.status ?? e.response?.status;
  const apiMsg = e.error?.message;
  const baseMsg = apiMsg ?? e.message;

  // Common cases — translate to user-actionable copy.
  if (status === 401 || /unauthor|invalid.*key|incorrect.*key/i.test(baseMsg)) {
    return `${providerLabel} rejected the API key (HTTP 401). Open Settings and re-enter the key for ${providerLabel}.`;
  }
  if (status === 404 || /model.*not.*(found|exist)/i.test(baseMsg)) {
    return `${providerLabel} doesn't recognise the model "${model}" (HTTP 404). Pick a different model from the model picker.`;
  }
  if (status === 429) {
    return `${providerLabel} rate-limited the request (HTTP 429). Wait a moment and try again, or switch to a different model.`;
  }
  if (status === 400) {
    return `${providerLabel} rejected the request (HTTP 400) for ${model}: ${baseMsg}`;
  }
  if (status && status >= 500) {
    return `${providerLabel} returned a server error (HTTP ${status}). The provider is having issues — try again shortly.`;
  }
  // Fallback: keep the raw SDK message but tag the provider/model.
  return `${providerLabel} (${model}): ${baseMsg}`;
}

/**
 * Classify a provider error into a short string for the audit log.
 * Never throws — unknown errors fall back to 'unknown'.
 */
function classifyProviderError(err: unknown): string {
  if (err instanceof MidStreamError) err = err.cause;
  if (!(err instanceof Error)) return 'unknown';
  const e = err as Error & { status?: number; response?: { status?: number } };
  const status = e.status ?? e.response?.status;
  if (status === 401) return 'auth';
  if (status === 429) return 'rate-limit';
  if (status === 404) return 'model-not-found';
  if (status === 400) return 'bad-request';
  if (status && status >= 500) return 'provider-error';
  if (e.message?.includes('abort')) return 'aborted';
  return 'unknown';
}
