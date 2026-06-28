import type { ToolDefinition } from '../providers/types';
import type { ToolCapability } from '../agent/modes';
import type { WorkspaceService } from '../workspace/service';
import type { BrowserWindow } from 'electron';
import type { DiffRequestPayload, DiffResponsePayload, Diagnostic } from '@shared/types';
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
import type { AgentBrowser } from '../browser/agent-browser';

/**
 * Minimal terminal interface exposed to tools — prevents tools from
 * importing TerminalManager directly and creating a circular dep chain.
 */
export interface TerminalRunner {
  run(
    command: string,
    cwd?: string,
    opts?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<{ id: string; code: number | null; output: string; timedOut?: boolean }>;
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
   * Execute the tool. `input` is the parsed JSON arguments from the model.
   * `ctx` carries the workspace service, cancellation signal, and a handle
   * to the main window for IPC back to the renderer (e.g. ask_followup).
   */
  execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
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
  diagnostics?: { collect: (pathFilter?: string) => Promise<Diagnostic[]> };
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
   * Subagent manager — available in multitask mode when subagent dispatch
   * is enabled. Tools that don't spawn child agents can safely ignore this.
   */
  subagentManager?: SubagentManager;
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
   * Agent browser — a hidden BrowserWindow the agent controls programmatically
   * via selector-based DOM operations (Phase 28B).
   * Present when wired in by the chat handler.
   */
  agentBrowser?: AgentBrowser;
  /**
   * The tool_use id of the call currently executing. Lets a tool tag work it
   * spawns (e.g. `new_task` → its subagents) so the renderer can attach UI to
   * the right tool card.
   */
  currentToolUseId?: string;
}

export interface ToolResult {
  /** String content stitched into the next user turn's tool_result. */
  content: string;
  /** True if the tool encountered an error — model can attempt recovery. */
  isError?: boolean;
}
