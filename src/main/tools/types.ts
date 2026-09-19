import type { ToolDefinition } from '../providers/types';
import type { ProviderId } from '@shared/types';
import type { ToolCapability } from '../agent/modes';
import type { WorkspaceService } from '../workspace/service';
import type { BrowserWindow } from 'electron';
import type { DiffRequestPayload, DiffResponsePayload, Diagnostic, ToolDisplay } from '@shared/types';
import type { Compactor } from '../agent/compactor';
import type { MemoryStore } from '../memory/store';
import type { GitService } from '../git/service';
import type { LspHost } from '../lsp/lsp-host';
import type { EmbeddingProvider } from '../index/embedders/types';
import type { VectorStore } from '../index/vector-store';
import type { SecretStore } from '../secrets';
import type { SubagentManager } from '../agent/subagent-manager';
import type { BackgroundManager } from '../background/manager';
import type { FileStateTracker } from '../agent/file-state-tracker';
import type { DNAScanner } from '../dna/scanner';
import type { ComposerQueue } from '../composer/queue';
import type { SnapshotStore } from '../snapshots/store';
import type { ChatPersistence } from '../persistence/chat-store';
import type { DependencyGraphStore } from '../dependency-graph/store';
import type { ArchitectureValidator } from '../architecture/validator';
import type { GhService } from '../gh/service';
import type { RailBrowserBridge } from '../browser/rail-browser';
import type { MCPManager } from '../mcp/manager';
import type { SkillLoader } from '../skills/loader';
import type { DiagnosticsAnswer } from '../ipc/problems-mention';

/**
 * Minimal terminal interface exposed to tools — prevents tools from
 * importing TerminalManager directly and creating a circular dep chain.
 */
export interface TerminalRunner {
  run(
    command: string,
    cwd?: string,
    opts?: {
      signal?: AbortSignal;
      timeoutMs?: number;
      onData?: (chunk: string) => void;
      /** A command that prints a local URL and is still alive SERVE_GRACE_MS
       *  later is a server: the run returns with `detached: true` and the
       *  process goes on as a background session under the same id. */
      detachOnServe?: boolean;
    }
  ): Promise<{
    id: string;
    code: number | null;
    output: string;
    timedOut?: boolean;
    detached?: boolean;
    urls?: string[];
    /** The signal that ended it, when a signal did — `code: null` on its own
     *  cannot tell a killed process from a clean one. */
    signal?: string;
    /** Set when the SHELL could not be launched at all. */
    spawnError?: string;
  }>;
  /** Start a process and return once it has had a moment to speak, leaving it
   *  running. Optional only for stubs and any future runner that genuinely
   *  cannot outlive a call — both real runners implement it (the desktop app
   *  over a PTY, the CLI over a detached spawn), and execute_command degrades
   *  to a clear refusal when it is absent rather than pretending. */
  startBackground?(
    command: string,
    cwd?: string,
    settleMs?: number
  ): Promise<{ id: string; output: string; newUrls: string[]; running: boolean }>;
  /** Current output of a background session; null when it is gone. */
  backgroundTail?(id: string, maxLines?: number): string | null;
  /** `closed` settles when the process TREE is actually gone. The call itself
   *  returns once the kill has been REQUESTED — on Windows that request is a
   *  spawned `taskkill /T /F` — so `stopped: true` is a statement about the
   *  request and not about the process: measured, a real dev server held its
   *  port for another 130ms after it. A caller that must not race the kill
   *  (reporting to the model, a test tearing down, anything about to rebind
   *  the port) awaits this. */
  stopBackground?(id: string): { stopped: boolean; output: string; closed: Promise<void> };
  listBackground?(): Array<{ id: string; command: string; startedAt: number; running: boolean }>;
  /** Local dev-server URLs sniffed from terminal output, newest first.
   *  Optional for test stubs; both real runners track them. */
  getDevServers?(): string[];
  /** ANSI-stripped tail of the most recently active terminal's output —
   *  the @terminal mention's payload. Optional, same caveat as above. */
  getRecentOutput?(maxLines?: number): string | null;
}

/**
 * Rejection message for a diff decision — when the user attached a
 * redirect instruction ("do it this way instead"), it rides back to the
 * model so the retry is steered instead of blind.
 */
export function rejectionContent(base: string, instruction?: string): string {
  return instruction && instruction.trim()
    ? `${base} The user says: "${instruction.trim()}". Revise the change to follow that instruction and try again.`
    : base;
}

/**
 * Note appended when the user applied an edited version of the proposal —
 * carries the reviewer's account of WHAT they changed (a partial hunk apply
 * says which hunks were dropped). Without it a half-applied write reads as a
 * clean success and the next turn re-sends the declined code.
 */
export function editedApplyNote(instruction?: string): string {
  return instruction && instruction.trim() ? `\n\n${instruction.trim()}` : '';
}

/**
 * Tool implementation contract. The model sees `definition` (the JSON
 * Schema) at request time, calls it by name with input, and gets back
 * `ToolResult.content` formatted as the message that's stitched into
 * the assistant's next turn.
 */
export interface Tool {
  readonly definition: ToolDefinition;
  /** Capability bucket — used for mode-based filtering. */
  readonly capability: ToolCapability;
  /**
   * Whether this tool requires user approval before execution. Read-only
   * tools default to false; destructive tools to true.
   */
  readonly destructive: boolean;
  /**
   * Whether this tool can run concurrently with other tool calls in the same
   * assistant turn without racing — i.e. it has no filesystem / shell /
   * network-write side effects. When omitted, `isToolParallelSafe` derives it
   * from `capability` (only `read` / `mcp-read` default true). The agent runs
   * an all-parallel-safe multi-tool turn concurrently; a single non-safe tool
   * in the turn forces the whole batch sequential. Set explicitly to override
   * the capability default.
   */
  readonly parallelSafe?: boolean;
  /**
   * Whether re-running this tool with identical input is safe (produces the
   * same effect, no partial-application risk). When omitted, `isToolIdempotent`
   * derives it from `capability` (only `read` / `mcp-read` default true). Gates
   * the transient-error auto-retry: a non-idempotent tool (a write, a shell
   * command) is never auto-retried because the first attempt may have already
   * applied part of its effect.
   */
  readonly idempotent?: boolean;
  /**
   * Execute the tool. `input` is the parsed JSON arguments from the model.
   * `ctx` carries the workspace service, cancellation signal, and a handle
   * to the main window for IPC back to the renderer (e.g. ask_followup).
   */
  execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/** One embedding-search hit — a VectorStore row minus the embedding itself. */
export interface SemanticHit {
  path: string;
  startLine: number;
  endLine: number;
  kind: string;
  name: string;
  content: string;
}

export interface ToolContext {
  workspace: WorkspaceService;
  signal: AbortSignal;
  mainWindow: BrowserWindow | null;
  /**
   * Pause the current tool call and surface a Monaco diff preview to the
   * user. Resolves when the user clicks Uygula (apply), Düzenle (edit),
   * or Reddet (reject). Optional — tools that don't write files can
   * ignore this entirely without breaking.
   */
  requestDiffApproval(
    payload: Omit<DiffRequestPayload, 'id'>
  ): Promise<DiffResponsePayload>;
  /**
   * Run a one-shot shell command via the PTY terminal manager. Output is
   * streamed live to the renderer's terminal pane and returned in full on
   * completion. Provided by the agent; present at tool-call time.
   */
  terminal: TerminalRunner;
  /**
   * Live stdout tail — when present, a long-running tool (execute_command)
   * forwards each output chunk here so the renderer can stream it into the
   * tool card instead of showing a black-box spinner until completion.
   * Wired by the agent per tool call (carries the active tool_use id).
   */
  emitToolOutput?: (chunk: string) => void;
  /**
   * Context compactor — available when the session was initialised with one.
   * Tools that don't touch context can safely ignore this field.
   */
  compactor?: Compactor;
  /**
   * Memory store — available when the session was initialised with one.
   * Memory tools read/write entries here; other tools can safely ignore it.
   */
  memory?: MemoryStore;
  /**
   * Diagnostics bridge — fetches Monaco editor markers from the renderer.
   * Present only when a main window is available.
   */
  /** The editor surface's markers, and whether it answered at all — an
   *  unanswered request is not a clean workspace. See problems-mention.ts. */
  diagnostics?: { collect: (pathFilter?: string) => Promise<DiagnosticsAnswer> };
  /**
   * Embedding search over the workspace index — backs `search_code`.
   * Absent when no embedder is configured, which the tool reports as a
   * "use search_files instead" rather than a bare failure.
   */
  /**
   * Find code by description. `mode` says HOW it answered: 'meaning' when an
   * embedding model ranked the chunks, 'text' when the store's own term
   * search did — which is what happens with no embedder configured or one
   * that refused. The tool reports the difference rather than presenting a
   * keyword match as a semantic one.
   */
  semanticSearch?: (
    query: string,
    limit: number,
    /** The turn's abort. Embedding the query is an HTTP call, and without
     *  this the user pressing stop left it running to its own deadline. */
    signal?: AbortSignal
  ) => Promise<{
    mode: 'meaning' | 'text';
    hits: SemanticHit[];
    /** How many chunks the workspace's index holds. Zero is "never built";
     *  a number with no hits is a question that did not land, which is a
     *  different answer and a different recovery. */
    indexedChunks: number;
  }>;
  /**
   * Skill catalogue — packaged procedures from ~/.vellum/skills,
   * .vellum/skills, and plugin skill dirs. `run_skill` resolves through it.
   */
  skillLoader?: SkillLoader;
  /**
   * Git service — vends SimpleGit instances keyed by workspace root.
   * Present when a workspace is open and GitService has been wired in.
   */
  git?: GitService;
  /**
   * TypeScript language server host — provides navigation, definitions,
   * references, hover, rename, and hierarchy queries. Present when a
   * workspace with TypeScript is open.
   */
  lsp?: LspHost;
  /**
   * Embedding provider — wraps OpenAI / Voyage / Ollama embed endpoints.
   * Present when indexing is configured in Settings → Index.
   */
  indexEmbedder?: EmbeddingProvider;
  /**
   * Vector store — SQLite-backed cosine-similarity search over indexed chunks.
   * Present when a workspace with an active embedder is open.
   */
  vectorStore?: VectorStore;
  /**
   * Secret store — access to generic (non-provider) secrets such as Tavily.
   * Present when the main process has wired it in via the chat handler.
   */
  secrets?: SecretStore;
  /**
   * Which provider this session is running on.
   *
   * Needed by anything that reaches for a FAST model: `resolveFastModel`
   * tries Haiku, then gpt-4o-mini, then the cheapest dependable model on the
   * provider the user ACTUALLY has — and that third step is the only one that
   * fires on a setup with neither Anthropic nor OpenAI configured, which is
   * this machine (measured: 100% Ollama Cloud + OpenRouter).
   */
  providerId?: ProviderId;
  /**
   * Subagent manager — available in multitask mode when subagent dispatch
   * is enabled. Tools that don't spawn child agents can safely ignore this.
   */
  subagentManager?: SubagentManager;
  /**
   * MCP manager — connected Model Context Protocol servers and their bridged
   * tools. Present when MCP is wired in. Tools that introspect the full
   * available toolset (e.g. list_capabilities) pass it to `getAllTools` so the
   * MCP-bridged tools are included.
   */
  mcpManager?: MCPManager;
  /**
   * Background manager — dispatches long-running agent tasks with optional
   * git worktree isolation. Present when wired in by the chat handler.
   */
  backgroundManager?: BackgroundManager;
  /**
   * File-state tracker — records read/write snapshots for change detection
   * and decay weight computation. Present in every standard session.
   */
  fileStateTracker?: FileStateTracker;
  /**
   * DNA scanner — auto-detects project conventions and persists to
   * .vellum/dna.json. Present when wired in by the chat handler.
   */
  dnaScanner?: DNAScanner;
  /**
   * Composer queue — pauses compose_changes tool calls for user review
   * of the full multi-file plan. Present when wired in by the chat handler.
   */
  composerQueue?: ComposerQueue;
  /**
   * Snapshot store — per-turn workspace state capture. Present when wired
   * in by the chat handler. Used by temporal-rewind tools.
   */
  snapshotStore?: SnapshotStore;
  /**
   * Chat persistence — required by branch_from_turn to fork the chat session.
   * Present when wired in by the chat handler.
   */
  chatPersistence?: ChatPersistence;
  /**
   * Active chat id — required by snapshot tools to look up per-chat snapshots.
   * Set when chatPersistence is wired in.
   */
  currentChatId?: string;
  /** The other sessions in this app, for the `sessions` tool. Built by the
   *  chat IPC layer, which alone knows which sessions are live. */
  sessions?: SessionControl;
  /**
   * Dependency graph store — import-based codebase map (Phase 23A).
   * Present when a workspace is open and the graph has been built.
   */
  dependencyGraph?: DependencyGraphStore;
  /**
   * Architecture validator — evaluates files against architectural rules
   * from .vellum/architecture.yaml (Phase 25A).
   */
  architectureValidator?: ArchitectureValidator;
  /**
   * GitHub CLI service — wraps `gh` for PR operations (Phase 26A).
   * Present when GhService has been instantiated and wired in.
   */
  gh?: GhService;
  /**
   * The rail's Browser tab, driven from main through the renderer. Present in
   * the desktop app; absent in the CLI and in the HTTP tool runner, where the
   * `browser` tool says so rather than pretending.
   */
  railBrowser?: RailBrowserBridge;
  /**
   * The tool_use id of the call currently executing. Lets a tool tag work it
   * spawns (e.g. `new_task` → its subagents) so the renderer can attach UI to
   * the right tool card.
   */
  currentToolUseId?: string;
}

/**
 * Why a result is an error, when it is one.
 *   - `fault`    - the tool itself failed: bad arguments, an exception, an
 *                  unreadable path. The tool's reliability metric counts these.
 *   - `refusal`  - the harness declined on purpose (read-before-edit, the
 *                  stuck detector). Discipline, not failure.
 *   - `exit`     - the command ran and the WORLD answered: non-zero, or too
 *                  slow. The tool worked; the test suite did not pass.
 * Absent means `fault` - every existing error site keeps its meaning.
 */
export type ToolErrorKind = 'fault' | 'refusal' | 'exit';

export interface ToolResult {
  errorKind?: ToolErrorKind;
  /** String content stitched into the next user turn's tool_result. */
  content: string;
  /** True if the tool encountered an error — model can attempt recovery. */
  isError?: boolean;
  /**
   * Images the MODEL should see alongside the text (the "seeing agent"
   * channel — take_screenshot feeds the rendered page back into the loop).
   * The agent packs these into the tool_result as canonical image blocks;
   * providers without image-in-tool-result support drop them in their own
   * translation layer.
   */
  images?: Array<{ mediaType: string; base64: string }>;
  /**
   * Optional structured render payload for the UI. Travels only on the
   * tool-execute-end event — never into the provider-bound tool_result and
   * never into persistence. See ToolDisplay in @shared/types.
   */
  display?: ToolDisplay;
}

/** What the `sessions` tool can see and do. Every method is synchronous
 *  except send, which may start a turn. */
export interface SessionControl {
  /** The chat the calling agent belongs to. */
  current: string | null;
  list(limit: number): Array<{
    id: string;
    title: string;
    updated: number;
    workspaceName: string | null;
    running: boolean;
    messageCount: number;
  }>;
  /** A full id from a unique prefix, or null. */
  resolve(prefix: string): string | null;
  /** The last `turns` user/assistant turns, oldest first. */
  read(chatId: string, turns: number): Array<{ role: 'user' | 'assistant'; text: string; tools?: string[] }>;
  search(query: string, limit: number): Array<{ chatId: string; title: string; snippet: string }>;
  send(chatId: string, text: string): Promise<{ ok: boolean; queued: boolean; error?: string }>;
}
