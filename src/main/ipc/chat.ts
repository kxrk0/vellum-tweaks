import { ipcMain, BrowserWindow, dialog, Notification } from 'electron';
import fs from 'node:fs/promises';
import { IPC } from '@shared/ipc-channels';
import { AutoFixBudget } from './auto-fix-budget';
import { applicableStages, readApplicabilityFacts } from '../verify/applicability';
import { findTargetedTests } from '../verify/targeted';
import { Agent } from '../agent/agent';
import { getMode } from '../agent/modes';
import { getProvider } from '../providers/registry';
import { visionRefusal } from '@shared/vision';
import { resolveFastModel as resolveCheapModel } from '../providers/fast-model';
import {
  parseDocsMentions,
  stripDocsMentions,
  loadPackageDoc,
  renderPackageDoc
} from '../context/package-docs';
import type { Provider } from '../providers/types';
import { streamWithRetry } from '../providers/retry';
import { toolsForMode } from '../tools/registry';
import { SecretStore } from '../secrets';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';
import { notifyUser } from '../core/notify';
import type { VectorEntry } from '../index/vector-store';

/** Lightweight session-state shape consumed by Pulse aggregator. */
interface SessionInfo {
  provider: ProviderId;
  model: string;
  mode: ModeId;
  sessionTokens: number;
}
import { WorkspaceService } from '../workspace/service';
import { DiffApprovalQueue } from '../diff/queue';
import { ComposerQueue } from '../composer/queue';
import { Compactor } from '../agent/compactor';
import { DiagnosticsBridge } from '../editor/diagnostics-bridge';
import { applyProblemsMention } from './problems-mention';
import type { DiagnosticsAnswer } from './problems-mention';
import type { ClaudeMdLoader } from '../agent/claudemd-loader';
import type { RulesLoader } from '../rules/loader';
import type { MemoryStore } from '../memory/store';
import type { TerminalRunner } from '../tools/types';
import type { CompactRequest, RichContentBlock, ComposerResponsePayload } from '@shared/types';
import { logger } from '../core/logger';
import type { AgentEvent, ModeId, ProviderId } from '@shared/types';
import type { HookManager } from '../hooks/manager';
import type { GitService } from '../git/service';
import { gitConnectionSnapshot, gitConnectionForPrompt } from '../git/connection';
import type { LspHost } from '../lsp/lsp-host';
import { workspaceIdFromPath, type ChatPersistence } from '../persistence/chat-store';
import { projectForWorkspaceId, setProjectChatSweeper } from './projects';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import type { SessionControl } from '../tools/types';
import type { ChatSession, FileAuthorship } from '@shared/types';
import type { VectorStore } from '../index/vector-store';
import type { IndexingPipeline } from '../index/pipeline';
import { SubagentManager } from '../agent/subagent-manager';
import { BackgroundManager } from '../background/manager';
import type { MCPManager } from '../mcp/manager';
import type { DNAScanner } from '../dna/scanner';
import type { SnapshotStore } from '../snapshots/store';
import type { DependencyGraphStore } from '../dependency-graph/store';
import type { ArchitectureValidator } from '../architecture/validator';
import type { GhService } from '../gh/service';
import type { RailBrowserBridge } from '../browser/rail-browser';
import type { PermissionEngine } from '../permissions/permission-engine';
import type { OrgToolPolicy } from '../agent/org-tools';
import { modelRefusal, agentBlockMessage } from '../org/model-gate';
import type { OrgModelPolicy, AgentBlock } from '../org/model-gate';
import type { ToolApprovalQueue } from '../permissions/tool-approval-queue';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { PrivacyManager } from '../privacy/privacy-manager';
import type { VerificationRunner } from '../verify/runner';
import type { ToolMetricsStore } from '../telemetry/tool-metrics';
import type { SkillLoader } from '../skills/loader';
import { TITLE_SYSTEM, buildTitlePrompt } from '../agent/prompts/tasks';
import type { ToolOutputStore } from '../tools/output-store';
import type { SpendManager } from '../spend/spend-manager';
import { FileStateTracker } from '../agent/file-state-tracker';
import { FileStateWatcher } from '../agent/file-watcher';
import { announceForeignChanges } from '../hooks/file-change-hook';
import { WorkspaceSettingsLoader } from '../settings/workspace-settings';
import { getActivePreview } from './preview';
import { reportAgentActivity } from '../core/agent-activity';
import { wrapContext } from '@shared/context-envelope';

// ── @codebase mention retrieval ───────────────────────────────────────────────

/** Approximate token count (4 chars ≈ 1 token). */
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Parse every `@codebase <query>` token in a message string.
 * Returns an array of {query, start, end} tuples where [start, end) is the
 * byte range of the full `@codebase QUERY` span (up to next newline or `@`).
 */
function parseCodebaseMentions(text: string): Array<{ query: string; start: number; end: number }> {
  const results: Array<{ query: string; start: number; end: number }> = [];
  const re = /@codebase\s+([^\n@]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const query = (m[1] ?? '').trim();
    if (query.length > 0) {
      results.push({ query, start: m.index, end: m.index + m[0].length });
    }
  }
  return results;
}

/**
 * Format a single retrieved chunk as a fenced code block with header.
 */
function formatChunk(entry: VectorEntry): string {
  return `\`${entry.path}:${entry.startLine}-${entry.endLine}\`\n\`\`\`\n${entry.content}\n\`\`\``;
}

const CODEBASE_TOKEN_CAP = 3000;
const CODEBASE_TOP_K = 5;

/**
 * Run retrieval for all `@codebase` mentions in `text`.
 * Returns { augmented, visible } where:
 *   - `augmented` is what the model sees (context prepended, tokens stripped)
 *   - `visible`   is what the renderer already showed the user (tokens stripped)
 *
 * If no mentions are found both equal `text` unchanged.
 */
async function applyCodebaseMentions(
  text: string,
  vectorStore: import('../index/vector-store').VectorStore | undefined,
  indexEmbedder: import('../index/embedders/types').EmbeddingProvider | undefined
): Promise<{ augmented: string; visible: string }> {
  const mentions = parseCodebaseMentions(text);
  if (mentions.length === 0) return { augmented: text, visible: text };

  const contextBlocks: string[] = [];
  let tokenBudget = CODEBASE_TOKEN_CAP;

  for (const mention of mentions) {
    let blockText: string;

    if (!vectorStore || !indexEmbedder) {
      blockText = `@codebase "${mention.query}": (codebase not yet indexed)`;
    } else {
      let embeddings: Float32Array[];
      try {
        embeddings = await indexEmbedder.embed([mention.query]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        blockText = `@codebase "${mention.query}": (embedding error — ${msg})`;
        contextBlocks.push(blockText);
        continue;
      }

      const embedding = embeddings[0];
      if (!embedding || embedding.length === 0) {
        blockText = `@codebase "${mention.query}": (embedder returned empty vector)`;
        contextBlocks.push(blockText);
        continue;
      }

      const results = await vectorStore.search(
        Array.from(embedding),
        CODEBASE_TOP_K,
        indexEmbedder.modelId
      );

      if (results.length === 0) {
        blockText = `@codebase "${mention.query}": (no matches — index may be empty)`;
        contextBlocks.push(blockText);
        continue;
      }

      const chunkLines: string[] = [`<!-- @codebase "${mention.query}" — top ${results.length} match${results.length === 1 ? '' : 'es'} -->`];
      for (const entry of results) {
        const chunk = formatChunk(entry);
        if (approxTokens(chunk) > tokenBudget) break;
        chunkLines.push(chunk);
        tokenBudget -= approxTokens(chunk);
      }
      blockText = chunkLines.join('\n\n');
    }

    contextBlocks.push(blockText);
  }

  // Strip all @codebase tokens from the user-visible text (walk backwards so
  // offsets stay valid). The model sees the question without the token too —
  // the retrieved context fully replaces it.
  let visible = text;
  for (let i = mentions.length - 1; i >= 0; i--) {
    const { start, end } = mentions[i]!;
    // Trim one trailing space if present (cosmetic).
    const trimEnd = end < visible.length && visible[end] === ' ' ? end + 1 : end;
    visible = visible.slice(0, start) + visible.slice(trimEnd);
  }
  visible = visible.trim();

  const augmented = contextBlocks.length > 0
    ? `${contextBlocks.join('\n\n')}\n\n---\n\n${visible}`
    : visible;

  return { augmented, visible };
}

const TERMINAL_MENTION_LINES = 100;

const AUTO_CONTEXT_TOP_K = 3;
const AUTO_CONTEXT_MIN_SCORE = 0.28;
const AUTO_CONTEXT_TOKEN_CAP = 1500;
const AUTO_CONTEXT_QUERY_CHARS = 600;

/**
 * Implicit retrieval (Cursor register): when the user asked a question with
 * no @codebase mention, embed the message itself and prepend the strongest
 * index matches. Relevance-thresholded — top-K alone would attach noise to
 * "thanks" — and half the @codebase token cap, since nobody asked for it.
 * Returns a context block or null (disabled path costs nothing).
 */
async function applyAutoContext(
  text: string,
  vectorStore: import('../index/vector-store').VectorStore | undefined,
  indexEmbedder: import('../index/embedders/types').EmbeddingProvider | undefined
): Promise<string | null> {
  if (!vectorStore || !indexEmbedder || !text.trim()) return null;
  // The keyless hashing embedder is lexical: its cosine says "shares words",
  // and every message shares words with something. The score floor below
  // was set for a semantic model; under the lexical one it let three chunks
  // of node_modules onto the front of a user's message. Implicit retrieval
  // waits for an embedder that means it.
  if (indexEmbedder.id === 'local') return null;
  try {
    const embeddings = await indexEmbedder.embed([text.slice(0, AUTO_CONTEXT_QUERY_CHARS)]);
    const embedding = embeddings[0];
    if (!embedding || embedding.length === 0) return null;
    const hits = await vectorStore.searchScored(
      Array.from(embedding),
      AUTO_CONTEXT_TOP_K,
      indexEmbedder.modelId
    );
    const relevant = hits.filter((h) => h.score >= AUTO_CONTEXT_MIN_SCORE);
    if (relevant.length === 0) return null;

    const lines: string[] = ['<!-- auto-context — semantically related code (no mention asked for this; ignore if irrelevant) -->'];
    let budget = AUTO_CONTEXT_TOKEN_CAP;
    for (const { entry } of relevant) {
      const chunk = formatChunk(entry);
      if (approxTokens(chunk) > budget) break;
      lines.push(chunk);
      budget -= approxTokens(chunk);
    }
    return lines.length > 1 ? lines.join('\n\n') : null;
  } catch {
    // Embedder/network hiccup — a convenience feature must never block a send.
    return null;
  }
}

/**
 * Expand `@terminal` tokens: strips the token from the text and returns
 * the tail of the most recently active terminal's output (ANSI-stripped)
 * as a separate context block. Runs BEFORE @codebase so the two context
 * sources compose instead of nesting inside each other's separators.
 * context is null when the message carries no token; it degrades to a
 * "(no terminal output)" note when no terminal has produced anything.
 */
function applyTerminalMention(
  text: string,
  terminal: { getRecentOutput?(maxLines?: number): string | null } | undefined
): { context: string | null; visible: string } {
  if (!/@terminal\b/.test(text)) return { context: null, visible: text };
  const visible = text.replace(/@terminal\b\s?/g, '').trim();
  const tail = terminal?.getRecentOutput?.(TERMINAL_MENTION_LINES) ?? null;
  const context = tail
    ? `<!-- @terminal — last ${TERMINAL_MENTION_LINES} lines of terminal output -->\n\`\`\`\n${tail}\n\`\`\``
    : '<!-- @terminal — no terminal output captured this session -->';
  return { context, visible };
}

/**
 * `@docs <package>` — the installed package's own README. Same compose
 * contract as @terminal/@git: returns the context block plus the text with
 * the token stripped, and degrades to an honest note when the package isn't
 * installed (a silent miss would let the model keep inventing the API).
 */
async function applyDocsMentions(
  text: string,
  root: string | null
): Promise<{ context: string | null; visible: string }> {
  const names = parseDocsMentions(text);
  if (names.length === 0) return { context: null, visible: text };
  const visible = stripDocsMentions(text);
  if (!root) {
    return { context: '<!-- @docs — no workspace open, cannot read node_modules -->', visible };
  }
  const blocks: string[] = [];
  for (const name of names) {
    const doc = await loadPackageDoc(root, name).catch(() => null);
    blocks.push(renderPackageDoc(name, doc));
  }
  return { context: blocks.join('\n\n'), visible };
}

const GIT_MENTION_DIFF_CAP = 60 * 1024;
/**
 * `@git` — the working tree's current state as context: `git status --short`
 * plus the uncommitted diff (staged + unstaged), capped so a giant refactor
 * doesn't blow the prompt. Same compose contract as @terminal: strips its
 * token, returns a standalone context block, never nests.
 */
async function applyGitMention(
  text: string,
  git: GitService,
  workspaceRoot: string | null
): Promise<{ context: string | null; visible: string }> {
  if (!/@git\b/.test(text)) return { context: null, visible: text };
  const visible = text.replace(/@git\b\s?/g, '').trim();
  if (!workspaceRoot) {
    return { context: '<!-- @git — no workspace open -->', visible };
  }
  try {
    const g = git.for(workspaceRoot);
    const status = (await g.raw(['status', '--short'])).trim();
    let diff = (await g.raw(['diff', 'HEAD'])).trim();
    let truncNote = '';
    if (diff.length > GIT_MENTION_DIFF_CAP) {
      diff = diff.slice(0, GIT_MENTION_DIFF_CAP);
      truncNote = '\n… (diff truncated)';
    }
    const context = status || diff
      ? `<!-- @git — working tree state -->\n\`\`\`\n${status || '(clean status)'}\n\`\`\`\n\`\`\`diff\n${diff || '(no uncommitted changes)'}${truncNote}\n\`\`\``
      : '<!-- @git — working tree clean, nothing uncommitted -->';
    return { context, visible };
  } catch (err) {
    logger.warn('@git mention failed:', err);
    return { context: '<!-- @git — not a git repository or git unavailable -->', visible };
  }
}

/**
 * A `role:'user'` message that carries only tool_result blocks — the
 * agent loop's reply to a tool-use turn. The UI doesn't count it as a
 * user turn (no authored text), so any renderer-turn-index → message
 * mapping must skip it.
 */
function isToolResultFrame(content: string | Array<{ type: string }>): boolean {
  return (
    typeof content !== 'string' &&
    content.length > 0 &&
    content.every((b) => b.type === 'tool_result')
  );
}

/**
 * Flatten a stored tool_result `content` field (either a plain string or
 * an array of text/image blocks) into a single display string. Image
 * blocks collapse to a `[image]` marker — the raw base64 is never worth
 * dumping into the transcript.
 */
function flattenToolResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (b && typeof b === 'object' && 'type' in b) {
          const block = b as { type: string; text?: string };
          if (block.type === 'text') return block.text ?? '';
          if (block.type === 'image') return '[image]';
        }
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * Module-level handle on the live send pipeline. Bound by
 * registerChatHandlers; out-of-process callers (HTTP API server) read it
 * via getChatDispatcher() so messages routed in over HTTP take the same
 * codebase-retrieval + hooks + agent path as IPC SendMessage.
 *
 * Null until the chat handler is registered (early in app boot).
 */
let _chatDispatcher: ((text: string) => Promise<void>) | null = null;

/** Read the live send-message dispatcher, or null when chat handlers
 *  haven't registered yet. */
export function getChatDispatcher(): ((text: string) => Promise<void>) | null {
  return _chatDispatcher;
}

/**
 * The provider and model the user is working with RIGHT NOW.
 *
 * Bound by registerChatHandlers, read by callers that need to spend a turn on
 * the user's own model rather than on one of their own choosing — the project
 * brain's distillation, for one (user call: "LLM gereken yerde aktif model").
 * The same module-handle idiom as getChatDispatcher, and for the same reason:
 * this state is per-session and lives inside the chat closure, so a consumer
 * registered earlier in boot cannot be handed it as an argument.
 *
 * Deliberately NOT the API key. The key is cached only once a turn has run,
 * and a user who opens a project and presses Build before saying anything has
 * a perfectly good model selected — the caller resolves the key itself, the
 * same way ensureAgent does.
 */
let _activeSelection: (() => { provider: ProviderId; model: string }) | null = null;

export function getActiveSelection(): { provider: ProviderId; model: string } | null {
  return _activeSelection?.() ?? null;
}

/**
 * The skill catalogue, set once it exists.
 *
 * Skills load after the plugin host, which is long after the chat handlers
 * register — so this cannot be a constructor argument. Agents read it through
 * a getter, which also means a skill added at runtime is visible to the next
 * tool call rather than the next session.
 */
let _skillLoader: SkillLoader | null = null;

export function setSkillLoader(loader: SkillLoader): void {
  _skillLoader = loader;
}

/**
 * Chat IPC handlers. A single Agent instance lives per session; it's
 * rebuilt when the provider or model changes (key rotation path).
 * Returns the SubagentManager so the caller can register its IPC handlers.
 */
export function registerChatHandlers(
  mainWindow: BrowserWindow,
  store: SecretStore,
  workspace: WorkspaceService,
  queue: DiffApprovalQueue,
  terminal: TerminalRunner,
  claudemd: ClaudeMdLoader,
  rules: RulesLoader,
  memory: MemoryStore,
  hooks: HookManager,
  git: GitService,
  lsp?: LspHost,
  chatPersistence?: ChatPersistence,
  indexPipeline?: IndexingPipeline,
  vectorStore?: VectorStore,
  mcpManager?: MCPManager,
  dnaScanner?: DNAScanner,
  snapshotStore?: SnapshotStore,
  dependencyGraph?: DependencyGraphStore,
  architectureValidator?: ArchitectureValidator,
  gh?: GhService,
  railBrowser?: RailBrowserBridge,
  permissionEngine?: PermissionEngine,
  auditLog?: LLMAuditLog,
  spendManager?: SpendManager,
  toolApprovalQueue?: ToolApprovalQueue,
  privacy?: PrivacyManager,
  verify?: VerificationRunner,
  toolMetrics?: ToolMetricsStore,
  toolOutputStore?: ToolOutputStore,
  orgPolicy?: OrgToolPolicy & OrgModelPolicy
): {
  subagentManager: SubagentManager;
  backgroundManager: BackgroundManager;
  getAgent: () => Agent | null;
  getCurrentChatId: () => string | null;
  /** Returns the currently active provider id. Read live; safe to call
   *  on any tick. Used by terminal-AI's fast-model resolver. */
  getCurrentProvider: () => ProviderId;
  /** Subscribe to session-change events (model / mode / token tally
   *  updates). Used by Pulse aggregator to fill its Session card without
   *  ChatManager exposing an event-emitter API. */
  subscribeSession: (cb: (info: SessionInfo) => void) => () => void;
  /** Subscribe to tool-execute-end events. Callback receives the tool name.
   *  Covers both the foreground agent and any agent created after subscription. */
  subscribeToolExecuted: (cb: (toolName: string) => void) => () => void;
  /** (Re)start the workspace file watcher on a new root. Call whenever the
   *  workspace changes so the watcher tracks the correct directory. */
  restartFileWatcher: (workspaceRoot: string) => void;
  /** Expose the FileStateWatcher so diff handlers can subscribe to external
   *  file changes while a diff approval overlay is open. */
  getFileStateWatcher: () => FileStateWatcher;
  /** The renderer's current Monaco markers. Pulse asks through this so a
   *  snapshot can tell a clean workspace from nobody answering. */
  collectDiagnostics: () => Promise<DiagnosticsAnswer>;
  /** Resolve the active provider + model + key — identical closure to the
   *  compactor summariser, exposed so git handlers can reuse it without
   *  duplicating the provider/model state. */
  resolveFastModel: () => Promise<{ fastProvider: Provider; fastModel: string; fastApiKey: string } | null>;
} {
  const diagnosticsBridge = new DiagnosticsBridge(mainWindow);
  const composerQueue = new ComposerQueue(mainWindow);
  // Shared file-state tracker — one instance per registerChatHandlers lifetime.
  // Passed into every Agent so read_file can detect stale content.
  const fileStateTracker = new FileStateTracker();
  const fileStateWatcher = new FileStateWatcher(fileStateTracker);
  // FileChanged — announce the changes the agent did NOT make. The
  // watcher already fires only for paths the agent has read, debounced;
  // `contentDiffersFromLastRead` is what separates somebody else's write
  // from the agent's own. See hooks/file-change-hook.ts.
  announceForeignChanges({
    watcher: fileStateWatcher,
    tracker: fileStateTracker,
    hooks,
    get root() {
      return workspace.getRoot();
    },
    readFile: (p) => fs.readFile(p, 'utf-8'),
  });
  // Start watching immediately if a workspace is already open.
  const _initialRoot = workspace.getRoot();
  if (_initialRoot) fileStateWatcher.start(_initialRoot);
  // Workspace settings loader — reads .vellum/settings.json for the active workspace.
  // Used to apply per-workspace provider/model/mode overrides on workspace change.
  const wsSettingsLoader = new WorkspaceSettingsLoader();
  let agent: Agent | null = null;
  let compactor: Compactor | null = null;

  // ── Parallel sessions ────────────────────────────────────────────────────
  // `agent`/`compactor` above remain the ACTIVE session's shortcuts (dozens
  // of call sites read them), but instances now survive a switch: the
  // outgoing pair parks here, keyed by chatId, and a running turn keeps
  // streaming in the background (its events are chatId-stamped, so the
  // renderer routes them to the sidebar dot instead of the timeline).
  interface ParkedSession {
    agent: Agent;
    compactor: Compactor | null;
    provider: ProviderId;
    model: string;
    mode: ModeId;
    apiKey: string;
  }
  const agentSessions = new Map<string, ParkedSession>();
  // Chats with a live turn — updated from the stamped event stream. Used to
  // protect running sessions from LRU eviction (and switch-kills).
  const runningChats = new Set<string>();
  const MAX_PARKED = 6;

  /** Evict the oldest idle parked sessions past the cap. Running sessions
   *  are never evicted — killing a background turn defeats the feature. */
  function pruneParked(): void {
    if (agentSessions.size <= MAX_PARKED) return;
    for (const [id, parked] of agentSessions) {
      if (agentSessions.size <= MAX_PARKED) break;
      if (runningChats.has(id) || id === currentChatId) continue;
      parked.agent.reset();
      agentSessions.delete(id);
    }
  }
  // Restore last-active provider+model from AppSettings so the user's choice
  // survives app restarts. Settings is read sync at startup; we just ask it
  // again here. Falls back to anthropic + sonnet when nothing's persisted.
  const _persistedSettings = loadAppSettingsSync();
  let currentProvider: ProviderId =
    (_persistedSettings.lastProvider ?? 'anthropic') as ProviderId;
  let currentModel: string =
    _persistedSettings.lastModel ?? 'claude-sonnet-4-6';
  let currentMode: ModeId = 'agent';
  // Whether the current provider/model/mode were overridden by workspace settings.
  // Cleared when the user manually calls ChangeModel or ChangeMode.
  let wsOverrideActive = false;
  // Running token tally for the current chat session. Reset whenever the
  // user starts a new chat (createChat) or switches sessions.
  const sessionInputTokens = 0;
  const sessionOutputTokens = 0;
  // Tiny pub-sub for session-change notifications.
  const sessionListeners = new Set<(info: SessionInfo) => void>();
  // Tiny pub-sub for tool-execute-end notifications (feeds Pulse audit card).
  const toolListeners = new Set<(toolName: string) => void>();
  /** What the provider says about the model this chat sends to. The live list
   *  when there is one, else the static table — `metaFor` is the provider's
   *  own answer and `models` is the floor beneath it. */
  const currentModelMeta = (): { supportsVision?: boolean; displayName?: string } | undefined => {
    const p = getProvider(currentProvider);
    return p?.metaFor?.(currentModel) ?? p?.models.find((m) => m.id === currentModel);
  };
  const fireSessionChanged = (): void => {
    const info: SessionInfo = {
      provider: currentProvider,
      model: currentModel,
      mode: currentMode,
      sessionTokens: sessionInputTokens + sessionOutputTokens,
    };
    for (const cb of sessionListeners) {
      try { cb(info); } catch (err) { logger.warn('[chat] session listener threw:', err); }
    }
  };
  let currentChatId: string | null = null;
  /** Cached API key — updated whenever ensureAgent resolves the key. */
  let currentApiKey: string = '';

  // SubagentManager — factory closes over live session state. Each dispatch
  // snapshots the current provider/model/mode and uses the cached API key
  // (populated on first ensureAgent call) to build isolated child AgentDeps.
  const subagentManager = new SubagentManager(
    () => {
      const provider = getProvider(currentProvider);
      if (!provider) throw new Error('No provider available for subagent dispatch.');
      if (!currentApiKey) throw new Error('API key not yet initialised; send a message first.');
      const mode = getMode(currentMode);
      return {
        provider,
        apiKey: currentApiKey,
        model: currentModel,
        mode,
        tools: toolsForMode(mode),
        workspace,
        mainWindow,
        diffQueue: queue,
        terminal,
        claudemd,
        rules,
        memory,
        hooks,
        diagnostics: diagnosticsBridge,
        git,
        lsp,
        indexEmbedder: indexPipeline?.getEmbedder(),
        vectorStore,
        secrets: store,
        privacy
      };
    },
    mainWindow
  );

  // BackgroundManager — shares the same deps factory as SubagentManager.
  const backgroundManager = new BackgroundManager(
    mainWindow,
    git,
    () => {
      const provider = getProvider(currentProvider);
      if (!provider) throw new Error('No provider available for background task dispatch.');
      if (!currentApiKey) throw new Error('API key not yet initialised; send a message first.');
      const mode = getMode(currentMode);
      return {
        provider,
        apiKey: currentApiKey,
        model: currentModel,
        mode,
        tools: toolsForMode(mode),
        workspace,
        mainWindow,
        diffQueue: queue,
        terminal,
        claudemd,
        rules,
        memory,
        hooks,
        diagnostics: diagnosticsBridge,
        git,
        lsp,
        indexEmbedder: indexPipeline?.getEmbedder(),
        vectorStore,
        secrets: store,
        privacy
      };
    }
  );

  // Sessions for which we've already kicked off auto-titling. Prevents the
  // generator from running on every turn — only the first complete exchange
  // matters; everything after that is the user's job (they can right-click
  // → Generate title to refresh).
  const autoTitledSessions = new Set<string>();

  function broadcast(event: AgentEvent, chatId?: string | null): void {
    if (!mainWindow.isDestroyed()) {
      // chatId rides as a SECOND IPC argument — an envelope, not a field on
      // AgentEvent itself, so the hand-mirrored event type (shared/types +
      // agent.ts + renderer lib/types) stays untouched. Falls back to the
      // active session for callers that don't stamp it.
      mainWindow.webContents.send(IPC.Chat.AgentEvent, event, chatId ?? currentChatId);
    }
    // Notify tool-executed listeners so Pulse can tally reads/writes/edits.
    if (event.type === 'tool-execute-end' && !event.isError) {
      for (const cb of toolListeners) {
        try { cb(event.name); } catch { /* ignore */ }
      }
    }
    // Auto-title on the first COMPLETE assistant response for a fresh session.
    // Hub mode has no manual "Generate title" affordance, so without this the
    // sidebar entry stays "New chat" forever. Gate on a final turn-end: an
    // intermediate one (more tool iterations coming, final===false) fires while
    // the assistant has only emitted a tool_use and no prose, so the title would
    // be drawn from the user prompt alone.
    const eventChatId = chatId ?? currentChatId;
    // Live-turn tracking for parallel sessions (LRU protection + status).
    if (eventChatId) {
      if (event.type === 'turn-started') runningChats.add(eventChatId);
      else if (
        (event.type === 'turn-end' && event.final !== false) ||
        event.type === 'error' ||
        event.type === 'aborted'
      ) {
        runningChats.delete(eventChatId);
      }
      // The same two edges the sidebar's amber dot uses are what the Discord
      // presence needs to say "Coding" rather than a state it inferred.
      reportAgentActivity({
        working: runningChats.size > 0,
        mode: runningChats.size > 0 ? currentMode : null,
      });
    }
    if (event.type === 'turn-end' && event.final !== false && eventChatId && chatPersistence) {
      if (!autoTitledSessions.has(eventChatId)) {
        autoTitledSessions.add(eventChatId);
        const session = chatPersistence.getChat(eventChatId);
        if (session && session.title === 'New chat') {
          void autoTitleSession(eventChatId);
        }
      }
    }
    // OS notification when a task finishes (or fails) while the window is in
    // the background — the whole point of an agent is walking away from it.
    // Focused window → the user is already watching; stay quiet.
    if (
      (event.type === 'turn-end' && event.final !== false) ||
      event.type === 'error'
    ) {
      if (
        Notification.isSupported() &&
        !mainWindow.isDestroyed() &&
        !mainWindow.isFocused()
      ) {
        const failed = event.type === 'error';
        // Lead the notification with the agent's actual closing words so the
        // user can judge from the toast whether it needs attention now.
        const lastAssistantText = (): string | null => {
          const history = agent?.getHistory() ?? [];
          for (let i = history.length - 1; i >= 0; i--) {
            const m = history[i];
            if (!m || m.role !== 'assistant') continue;
            const blocks = typeof m.content === 'string'
              ? [{ type: 'text', text: m.content }]
              : m.content;
            const text = (blocks as Array<{ type: string; text?: string }>)
              .filter((b) => b.type === 'text' && b.text)
              .map((b) => b.text)
              .join(' ')
              .trim();
            if (text) return text;
          }
          return null;
        };
        const notification = new Notification({
          title: failed ? 'Vellum Code — task failed' : 'Vellum Code — task finished',
          body: failed
            ? (event.message || 'The agent stopped with an error.').slice(0, 160)
            : (lastAssistantText() ?? 'The agent finished and is waiting for you.').slice(0, 160),
          silent: false,
        });
        notification.on('click', () => {
          if (mainWindow.isDestroyed()) return;
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        });
        notification.show();
      }
    }
  }

  // ── Memory suggestion — learn from corrections ─────────────────────────
  // When the user pushes back ("no, ...", "hayır ...", "don't ..."), a
  // fast-model pass tries to distil ONE durable preference out of it and
  // offers it as a one-click save (chip in the composer status line).
  // Fire-and-forget: never delays or blocks the actual send.
  const CORRECTION_RE =
    /^(no[,.\s!]|nope|hayır|hayir|yanlış|yanlis|öyle değil|oyle degil|don'?t\b|stop\b|not like|instead\b|never\b|asla\b|yapma\b)/i;

  async function suggestMemoryFromCorrection(text: string): Promise<void> {
    try {
      const fast = await resolveFastModel();
      if (!fast) return;
      const stream = streamWithRetry(() => fast.fastProvider.stream(
        {
          model: fast.fastModel,
          system:
            'You extract durable user preferences from corrections given to a coding agent. ' +
            'Respond with ONE imperative sentence (max 20 words) capturing the lasting rule — ' +
            'e.g. "Always use tabs in this project" — or exactly NONE when the correction is ' +
            'situational (about one file, one bug, one moment) rather than a lasting preference.',
          messages: [{ role: 'user', content: `Correction:\n${text.slice(0, 600)}` }],
          tools: [],
          toolChoice: { type: 'none' },
          maxTokens: 60,
        },
        fast.fastApiKey
      ));
      const parts: string[] = [];
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') parts.push(chunk.text);
      }
      const suggestion = parts.join('').trim();
      if (!suggestion || /^NONE\b/i.test(suggestion) || suggestion.length > 200) return;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.Memory.Suggestion, { text: suggestion });
      }
    } catch {
      // Convenience path — swallow everything.
    }
  }

  async function autoTitleSession(chatId: string): Promise<void> {
    if (!chatPersistence) return;
    const history = chatPersistence.loadHistory(chatId);
    // Need at least one user msg + one assistant reply to summarise.
    if (history.length < 2) return;
    const fast = await resolveFastModel();
    if (!fast) return;

    // Build the snippet from text-bearing turns only. A tool-heavy turn's last
    // few raw messages are tool_use / tool_result frames with no prose, which
    // would feed the titler empty lines; drop them and keep the real exchange.
    const textTurns = history
      .map((m) => {
        const text =
          typeof m.content === 'string'
            ? m.content
            : (m.content as Array<{ type: string; text?: string }>)
                .filter((b) => b.type === 'text')
                .map((b) => b.text ?? '')
                .join(' ');
        return { role: m.role, text: text.trim() };
      })
      .filter((t) => t.text.length > 0);
    if (textTurns.length === 0) return;
    const snippet = textTurns
      .slice(-4)
      .map((t) => `${t.role}: ${t.text.slice(0, 300)}`)
      .join('\n');

    let title: string | null = null;
    try {
      const stream = streamWithRetry(() => fast.fastProvider.stream(
        {
          model: fast.fastModel,
          system:
            TITLE_SYSTEM,
          messages: [
            { role: 'user', content: buildTitlePrompt(snippet) },
          ],
          tools: [],
          toolChoice: { type: 'none' },
        },
        fast.fastApiKey
      ));
      const parts: string[] = [];
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') parts.push(chunk.text);
      }
      title = parts.join('').trim().replace(/^["']|["']$/g, '').slice(0, 80) || null;
    } catch (err) {
      // WHICH model failed is the whole content of a 404 here.
      logger.warn(`autoTitleSession stream failed (${fast.fastProvider.id}/${fast.fastModel}):`, err);
      // Allow a retry on the next turn-end if this one errored out.
      autoTitledSessions.delete(chatId);
      return;
    }

    if (title) {
      chatPersistence.updateChat(chatId, { title });
      const updated = chatPersistence.getChat(chatId);
      if (updated) broadcastSessionChanged(updated);
    }
  }

  /**
   * Resolve the model for one-off summarisation tasks (titles, compaction).
   * Prefers the cheap tier from providers/fast-model (Haiku → 4o-mini →
   * cheapest of current provider) — burning the main model on a 300-word
   * summary is pure cost. Falls back to the user's current provider + model
   * when no cheap handle resolves, and ALWAYS uses the current provider when
   * privacy localOnly is on (the cheap tier may live at a different vendor,
   * which would leak conversation text to a host the user opted out of).
   */
  async function resolveFastModel(): Promise<{ fastProvider: Provider; fastModel: string; fastApiKey: string } | null> {
    if (!privacy?.get().localOnly) {
      const cheap = await resolveCheapModel(store, currentProvider).catch(() => null);
      // The cheap tier picks on its own, so nobody can be told it was
      // refused — fall through to the current handle instead, which the
      // line below gates in turn.
      if (cheap && !modelRefusal(cheap.fastProvider.id, cheap.fastModel, orgPolicy)) {
        return cheap;
      }
    }
    if (modelRefusal(currentProvider, currentModel, orgPolicy)) return null;
    const p = getProvider(currentProvider);
    if (!p) return null;
    const workspaceRoot = workspace.getRoot() ?? undefined;
    const apiKey = await store.getApiKey(currentProvider, workspaceRoot);
    if (!apiKey) return null;
    return { fastProvider: p, fastModel: currentModel, fastApiKey: apiKey };
  }

  /**
   * The agent for this session, or WHY there is none. It used to answer
   * `null` for both of its failures and every call site printed the
   * missing-key line, so an unknown provider id sent the user to add a key
   * for something with no row in Settings.
   */
  async function ensureAgent(): Promise<{ ok: true; agent: Agent } | { ok: false; block: AgentBlock }> {
    if (agent) return { ok: true, agent };
    // The backstop for the org policy: a model reaches here from a
    // persisted chat row, from workspace settings, or from lastModel
    // written before the policy landed — none of them a choice anybody
    // made today.
    const refused = modelRefusal(currentProvider, currentModel, orgPolicy);
    if (refused) return { ok: false, block: { kind: 'policy', reason: refused } };
    const provider = getProvider(currentProvider);
    if (!provider) {
      return { ok: false, block: { kind: 'no-provider', provider: currentProvider } };
    }
    // Pass the workspace path so workspace-scoped keys take priority over global.
    const workspaceRoot = workspace.getRoot() ?? undefined;
    const apiKey = await store.getApiKey(currentProvider, workspaceRoot);
    if (!apiKey) return { ok: false, block: { kind: 'no-key', provider: currentProvider } };
    // Cache the resolved key so SubagentManager's deps factory can use it synchronously.
    currentApiKey = apiKey;
    const mode = getMode(currentMode);

    agent = new Agent({
      provider,
      apiKey,
      model: currentModel,
      mode,
      tools: toolsForMode(mode),
      workspace,
      mainWindow,
      diffQueue: queue,
      terminal,
      skillLoader: () => _skillLoader ?? undefined,
      toolOutputStore,
      anthropic1M: () => loadAppSettingsSync().anthropic1MContext === true,
      devServers: () => terminal.getDevServers?.() ?? [],
      activePreview: () => getActivePreview(),
      churn: () => {
        const root = workspace.getRoot();
        return root ? git.churnSummary(root) : [];
      },
      gitConnection: () => gitConnectionForPrompt(gitConnectionSnapshot()),
      coreFiles: () => dependencyGraph?.coreFiles(8) ?? [],
      toolMetrics,
      toolHints: (model) => toolMetrics?.hints(workspace.getRoot(), model) ?? [],
      claudemd,
      rules,
      memory,
      hooks,
      diagnostics: diagnosticsBridge,
      git,
      lsp,
      chatPersistence: chatPersistence ?? undefined,
      currentChatId: currentChatId ?? undefined,
      sessions: sessionControl,
      indexEmbedder: indexPipeline?.getEmbedder(),
      vectorStore,
      secrets: store,
      subagentManager,
      backgroundManager,
      mcp: mcpManager,
      dnaScanner,
      composerQueue,
      snapshotStore,
      dependencyGraph,
      architectureValidator,
      gh,
      railBrowser,
      permissionEngine,
      orgPolicy,
      toolApprovalQueue,
      auditLog,
      spendManager,
      privacy,
      fileStateTracker,
      failover: async () => {
        const s = loadAppSettingsSync();
        const fbProvider = s.failoverProvider ?? null;
        const fbModel = s.failoverModel ?? null;
        if (!fbProvider || !fbModel) return null;
        if (fbProvider === currentProvider && fbModel === currentModel) return null;
        // localOnly: never fail over to a cloud vendor the user opted out of.
        if (privacy?.get().localOnly && fbProvider !== 'ollama') return null;
        // Same shape as the line above: nobody chose this swap, so a
        // refusal has nobody to tell — declining to swap is the answer.
        if (modelRefusal(fbProvider, fbModel, orgPolicy)) return null;
        const p = getProvider(fbProvider);
        if (!p) return null;
        const key = await store.getApiKey(fbProvider, workspace.getRoot() ?? undefined);
        if (!key && fbProvider !== 'ollama') return null;
        // Keep the session's provider/model/key state truthful so the status
        // bar, subagent deps factory, and stale-key invalidation all follow.
        currentProvider = fbProvider;
        currentModel = fbModel;
        currentApiKey = key ?? '';
        fireSessionChanged();
        return { provider: p, apiKey: key ?? '', model: fbModel };
      },
    });

    // Wire up the compactor. The summariser is a lazy closure resolved fresh
    // per compact() call — cheap tier first (summarising with the main model
    // is pure cost), current provider + model as the fallback.
    compactor = new Compactor({
      agent,
      summariser: async () => {
        const fast = await resolveFastModel();
        if (!fast) return null;
        return { provider: fast.fastProvider, model: fast.fastModel, apiKey: fast.fastApiKey };
      },
      mainWindow,
      mode: () => getMode(currentMode),
      workspace,
      claudemd,
      rules,
      memory,
      hooks
    });
    agent.updateDeps({ compactor });

    // A rebuilt agent starts EMPTY; the chat it belongs to does not. The
    // transcript is in SQLite, and an agent that came back without it answered
    // every message as if the conversation had just begun — the screen still
    // showed the history and the model could not see a word of it. A model
    // switch did exactly that: `ChangeModel` drops the agent so the new key and
    // model take effect, `invalidateStaleAgent` drops it when a key changes,
    // and neither one replays anything (user report 2026-09-10 — "chat
    // geçmişini göremiyor musun", with the earlier turns sitting right there in
    // the timeline).
    //
    // Replayed here, at the one place an agent is born, so no future caller can
    // forget it. A brand-new chat finds no rows and stays empty, and
    // EditAndResubmit still slices afterwards, so the truncating paths are
    // unaffected.
    if (chatPersistence && currentChatId) {
      const prior = chatPersistence.loadHistory(currentChatId);
      if (prior.length > 0) agent.replaceHistory(prior);
    }

    // SessionStart — fired once when a new agent session is created.
    void hooks.fire('SessionStart', {});

    // Bind the chatId at creation time: this agent's events stay stamped
    // with ITS chat even after the user switches away mid-turn.
    const boundChatId = currentChatId;
    agent.on((e) => broadcast(e, boundChatId));
    if (boundChatId) {
      agentSessions.set(boundChatId, {
        agent,
        compactor,
        provider: currentProvider,
        model: currentModel,
        mode: currentMode,
        apiKey: currentApiKey,
      });
      pruneParked();
    }
    // The chat now has a provider, a model and a mode that it is actually
    // running with. Written here rather than only on an explicit change,
    // because most chats never change one — which is why every row on this
    // machine held three nulls.
    persistSessionMeta();
    return { ok: true, agent };
  }

  /**
   * Ensure a chat session exists before the agent runs. Hub mode lets the
   * user drop straight into chatting from the welcome screen; without this,
   * messages are sent through ensureAgent → sendMessage with currentChatId
   * still null, so nothing persists and no session row appears in the
   * sidebar. Called from both SendMessage / SendRichMessage entry points.
   */
  function ensureChatSession(): void {
    if (currentChatId || !chatPersistence) return;
    const root = workspace.getRoot();
    // Project-less chats use an EMPTY workspaceId, not a sentinel string: the
    // Hub sidebar's Chats section shows sessions where `!workspaceId` is truthy
    // (and ProjectsSection matches a project by equality). A non-empty sentinel
    // like 'no-workspace' is truthy → the auto-created chat would match no
    // project AND fail the Chats filter, vanishing from the sidebar entirely.
    const wid = root ? workspaceIdFromPath(root) : '';
    const session = chatPersistence.createChat(wid);
    currentChatId = session.id;
    saveAppSettings({ lastActiveChatId: session.id });
    broadcastSessionChanged(session);
  }

  // Re-resolve the current provider's key and drop the cached agent if it
  // vanished or changed. ensureAgent() bakes the key in at construction and
  // returns the same instance forever, so without this a key removed/changed
  // in Settings would keep working until a model switch or restart.
  async function invalidateStaleAgent(): Promise<void> {
    const freshKey = await store.getApiKey(currentProvider, workspace.getRoot() ?? undefined);
    if (agent && freshKey !== currentApiKey) {
      if (currentChatId) agentSessions.delete(currentChatId);
      agent = null;
      compactor = null;
    }
  }

  /**
   * Typecheck a turn that wrote files — and tell only the user.
   *
   * The three end-of-turn mechanisms that used to steer the model were
   * removed because each one sent it back to work and made it write its
   * summary a second time. The check itself was never the problem; feeding
   * the result back was. So this runs after the turn has fully settled,
   * outside the agent loop, and broadcasts to the renderer only. The model
   * is not told, cannot react, and cannot answer twice.
   *
   * Silent on success and silent on infrastructure trouble: a failing check
   * is worth a line, a passing one is noise, and a runner that cannot start
   * is not the user's problem mid-conversation.
   */
  /**
   * One automatic fix attempt per user turn, and no more.
   *
   * The post-turn check used to broadcast to the renderer only, on purpose:
   * the three end-of-turn mechanisms removed on 2026-08-17 each sent the model
   * back to work and bought a second summary. The user reversed that call on
   * 2026-09-17 — a chip that waits to be clicked is a broken build the agent
   * walked away from — so the result now goes to the model.
   *
   * What made the old mechanisms bad is still true, so the shape is narrow.
   * ONE attempt: if the fix turn fails the check as well, it stops and the
   * chip is there for the user to decide. Without this, a failure the model
   * cannot fix is a loop that spends until someone notices. Reset by the next
   * real user message, because that is a new piece of work.
   */
  const autoFix = new AutoFixBudget();

  async function runPostTurnCheck(
    agentRef: Agent,
    runner: VerificationRunner | undefined,
    win: BrowserWindow | null,
    chatId: string | null
  ): Promise<void> {
    if (!runner || !win || win.isDestroyed()) return;
    const touched = agentRef.filesTouchedThisTurn();
    if (touched.length === 0) return;
    try {
      /**
       * A stage that cannot run here is NOT a stage that failed.
       *
       * `verify/applicability.ts` was written for exactly this, tested, and
       * never called by anything — so the auto-check ran its configured stages
       * unconditionally. In a folder with one index.html and no package.json,
       * `npx tsc --noEmit` exits non-zero because there is no project, the
       * result is read as `fail`, and the harness attributes a broken build to
       * the model's last edit. Reported from use on 2026-09-17, where it then
       * spent a whole turn explaining that TypeScript is not involved — which
       * is the exact sentence that module's own comment predicted.
       */
      const root = workspace.getRoot();
      const facts = await readApplicabilityFacts(root, touched);
      const stages = applicableStages(runner.getAutoStages(), facts);
      if (stages.length === 0) return;

      // Everything but tests runs as it always did.
      const others = stages.filter((s) => s !== 'tests');
      let failed = others.length
        ? (await runner.run(undefined, { stages: others })).find((r) => r.status === 'fail')
        : undefined;

      /**
       * The tests stage, when the user has put it in `autoStages`, runs the
       * tests for what this turn TOUCHED rather than the whole suite.
       *
       * `verify/targeted.ts` was written for this and called by nothing, so
       * `tests` in autoStages meant `npm test` — minutes, on every writing
       * turn, which is why nobody turns it on. Its own note gives the reason it
       * exists: typecheck was the only practical auto stage, so a behavioural
       * regression sailed through with a green chip. A turn edits a module, the
       * types still line up, and its own test is broken.
       *
       * Three sources, capped at twelve files: a touched file that IS a test,
       * its sibling by naming convention, and importers of it that are tests.
       * `runTargetedTests` answers null unless the workspace actually has
       * vitest or jest, so nothing new runs where nothing can.
       *
       * Only when nothing has failed yet: a broken typecheck is the news, and
       * running tests against code that does not compile spends the turn to
       * repeat it.
       */
      if (!failed && stages.includes('tests') && dependencyGraph && root) {
        const testFiles = findTargetedTests(touched, {
          dependents: (p) => dependencyGraph.dependents(p),
          fileExists: (p) => existsSync(path.join(root, p)),
        });
        const targeted = await runner.runTargetedTests(testFiles);
        if (targeted?.status === 'fail') failed = targeted;
      }

      if (!failed || win.isDestroyed()) return;
      win.webContents.send(IPC.Verify.TurnCheck, {
        stage: failed.stage,
        errorCount: failed.errorCount ?? null,
        chatId,
      });

      // Hand it to the model. The chip above stays — it is what the user reads
      // when this attempt is spent, and what they click for a second one.
      if (!autoFix.claim()) return;
      const count =
        failed.errorCount === null || failed.errorCount === undefined
          ? ''
          : ` (${failed.errorCount} error${failed.errorCount === 1 ? '' : 's'})`;
      // Inside the context envelope: the model reads it, and the transcript
      // does not show it. It went in as plain text, so a reopened chat replayed
      // it as a user bubble full of harness prose the person never typed — the
      // exact complaint the envelope was built for in the first place
      // (user screenshot 2026-09-17). Live it was invisible, because the
      // renderer draws the user's bubble when the user sends; only a reload
      // brought it back. Invisible-then-appearing is worse than either.
      void dispatchUserText(
        wrapContext([
          `The project's ${failed.stage} does not pass after your last turn${count}. ` +
            `Run it, read the failures, and fix them. ` +
            `Open with one short sentence saying you are continuing because ${failed.stage} failed, ` +
            `so the person reading the transcript knows why the session picked back up.`,
        ]),
        { auto: true }
      );
    } catch {
      // Verification breaking must never surface as a conversation error.
    }
  }

  // Shared send pipeline. Both the IPC SendMessage handler and the
  // module-level dispatcher (used by the HTTP API server) route through
  // this single function so the agent loop, hooks, codebase retrieval,
  // and broadcast surface stay in lockstep.
  async function dispatchUserText(
    text: string,
    opts?: { auto?: boolean }
  ): Promise<void> {
    ensureChatSession();
    // A real user message is a new piece of work, so the automatic fix attempt
    // is available again. An auto-sent one must NOT reset it, or the attempt
    // it just spent would be refunded and the loop would have no floor.
    autoFix.noteDispatch(opts?.auto ? 'auto' : 'user');
    // Context mentions in sequence, each stripping its token before the
    // next runs — @terminal, then @git, then @codebase retrieval on the
    // cleaned text. The hook always receives the fully stripped text.
    const term = applyTerminalMention(text, terminal);
    const gitCtx = await applyGitMention(term.visible, git, workspace.getRoot());
    const problems = await applyProblemsMention(gitCtx.visible, diagnosticsBridge);
    const docs = await applyDocsMentions(problems.visible, workspace.getRoot());
    const codebase = await applyCodebaseMentions(
      docs.visible,
      vectorStore,
      indexPipeline?.getEmbedder()
    );
    // Implicit retrieval — only when the user attached no explicit context
    // (no @codebase ran, no @terminal/@git/@problems) and opted in.
    const noExplicitContext =
      !term.context && !gitCtx.context && !problems.context && !docs.context &&
      codebase.augmented === codebase.visible;
    const autoBlock =
      noExplicitContext && loadAppSettingsSync().autoContext === true
        ? await applyAutoContext(codebase.visible, vectorStore, indexPipeline?.getEmbedder())
        : null;
    // Everything the harness adds rides in one envelope the renderer strips;
    // the model reads it, the bubble shows only the user's words.
    const contextBlocks = [autoBlock, term.context, gitCtx.context, problems.context, docs.context]
      .filter((b): b is string => !!b);
    const envelope = wrapContext(contextBlocks);
    const augmented = envelope ? `${envelope}\n\n${codebase.augmented}` : codebase.augmented;
    const visible = codebase.visible;
    const hookText = visible || text;

    // Correction? Try to learn from it in the background.
    if (CORRECTION_RE.test(visible.trimStart())) {
      void suggestMemoryFromCorrection(visible);
    }

    // UserPromptSubmit — hooks may block the message before agent picks it up.
    const blockResult = await hooks.fire('UserPromptSubmit', { text: hookText });
    if (blockResult?.outcome === 'block') {
      broadcast({
        type: 'error',
        message: blockResult.reason ?? 'Message blocked by hook'
      });
      return;
    }

    await invalidateStaleAgent();
    const ready = await ensureAgent();
    if (!ready.ok) {
      broadcast({ type: 'error', message: agentBlockMessage(ready.block) });
      return;
    }
    const a = ready.agent;
    const turnStarted = Date.now();
    try {
      await a.sendMessage(augmented);
    } catch (err) {
      logger.error('sendMessage threw:', err);
    }
    // Long turn finished while the user was elsewhere — worth a ping.
    // Short turns skip it: the user hasn't had time to tab away and mean it.
    if (Date.now() - turnStarted > 30_000) {
      notifyUser(mainWindow, 'Vellum finished working', visible.slice(0, 120));
    }
    void runPostTurnCheck(a, verify, mainWindow, currentChatId);
  }

  // Register the dispatcher at module scope so out-of-process callers
  // (HTTP API server) can route through the exact same send path. Stays
  // bound to the latest registerChatHandlers invocation (single-instance
  // app, so practically just the one).
  _chatDispatcher = dispatchUserText;
  _activeSelection = () => ({ provider: currentProvider, model: currentModel });

  ipcMain.handle(IPC.Chat.SendMessage, (_e, text: string) => dispatchUserText(text));

  // Mid-run steering — queue a message while the agent loop is running. The
  // agent injects it at the next iteration boundary (emitting 'user-injected'
  // for the timeline). Accepts a plain string or RichContentBlock[] (text +
  // image attachments — the shape maps 1:1 to provider ContentBlocks, same as
  // SendRichMessage). Returns { queued: false } when no turn is in flight —
  // covers the race where the turn ended between the renderer's busy check
  // and this call — so the renderer falls back to a normal send.
  ipcMain.handle(IPC.Chat.QueueUserMessage, (_e, input: string | RichContentBlock[]) => {
    if (Array.isArray(input)) {
      const refusal = visionRefusal(input, currentModel, currentModelMeta());
      if (refusal) {
        broadcast({ type: 'error', message: refusal });
        return { queued: false, refused: true };
      }
    }
    const steering = typeof input === 'string'
      ? input
      : (input as import('../providers/types').ContentBlock[]);
    const queued = agent?.enqueueUserInput(steering) ?? false;
    return { queued };
  });

  // Drop everything still waiting in the steering queue (the composer's
  // "queued" chip cancel action).
  ipcMain.handle(IPC.Chat.CancelQueuedMessages, () => {
    return { cancelled: agent?.clearPendingInputs() ?? 0 };
  });

  ipcMain.handle(IPC.Chat.SendRichMessage, async (_e, blocks: RichContentBlock[]) => {
    // The backstop. The composer refuses first, but it is one of several
    // callers and the provider's substitution is silent: an image handed to a
    // text-only model becomes a line of prose inside the user's own message,
    // and until this guard existed the only thing that ever mentioned it was
    // the model's reply (user report 2026-09-19, four times over).
    const refusal = visionRefusal(blocks, currentModel, currentModelMeta());
    if (refusal) {
      broadcast({ type: 'error', message: refusal });
      return;
    }
    ensureChatSession();
    // @codebase eager retrieval — rewrite text blocks that contain @codebase tokens.
    // Non-text blocks (images) are passed through unchanged.
    const rewrittenBlocks: RichContentBlock[] = [];
    const contextSegments: string[] = [];

    for (const block of blocks) {
      if (block.type === 'text') {
        const term = applyTerminalMention(block.text, terminal);
        if (term.context) contextSegments.push(term.context);
        const gitCtx = await applyGitMention(term.visible, git, workspace.getRoot());
        if (gitCtx.context) contextSegments.push(gitCtx.context);
        const problems = await applyProblemsMention(gitCtx.visible, diagnosticsBridge);
        if (problems.context) contextSegments.push(problems.context);
        const { augmented, visible } = await applyCodebaseMentions(
          problems.visible,
          vectorStore,
          indexPipeline?.getEmbedder()
        );
        if (augmented !== block.text) {
          // Retrieval ran — split into context prepend + clean user text.
          // We'll inject the context as a leading text block after the loop.
          const separatorIdx = augmented.indexOf('\n\n---\n\n');
          if (separatorIdx !== -1) {
            contextSegments.push(augmented.slice(0, separatorIdx));
            rewrittenBlocks.push({ type: 'text', text: visible });
          } else {
            rewrittenBlocks.push({ type: 'text', text: augmented });
          }
        } else {
          rewrittenBlocks.push(block);
        }
      } else {
        rewrittenBlocks.push(block);
      }
    }

    // Implicit retrieval on the rich path too — same no-explicit-context gate.
    if (contextSegments.length === 0 && loadAppSettingsSync().autoContext === true) {
      const joined = rewrittenBlocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      const autoBlock = await applyAutoContext(joined, vectorStore, indexPipeline?.getEmbedder());
      if (autoBlock) contextSegments.push(autoBlock);
    }

    // Prepend all retrieved context as the first text block — in the envelope
    // the renderer strips, so the bubble keeps only what the user typed.
    const finalBlocks: RichContentBlock[] = contextSegments.length > 0
      ? [{ type: 'text', text: wrapContext(contextSegments) }, ...rewrittenBlocks]
      : rewrittenBlocks;

    const textParts = finalBlocks
      .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
      .map((b) => b.text)
      .join(' ');
    const blockResult = await hooks.fire('UserPromptSubmit', { text: textParts });
    if (blockResult?.outcome === 'block') {
      broadcast({ type: 'error', message: blockResult.reason ?? 'Message blocked by hook' });
      return;
    }

    await invalidateStaleAgent();
    const ready = await ensureAgent();
    if (!ready.ok) {
      broadcast({ type: 'error', message: agentBlockMessage(ready.block) });
      return;
    }
    const a = ready.agent;

    // RichContentBlock maps 1:1 to providers/types ContentBlock for text + image.
    // Image blocks use the same base64 source shape Anthropic expects, so we can
    // pass them through without conversion. TypeScript treats them as compatible
    // because both have { type: 'text'; text: string } and the image shape is
    // structurally identical to what the Anthropic provider adapter expects.
    try {
      await a.sendRichMessage(
        finalBlocks as import('../providers/types').ContentBlock[]
      );
    } catch (err) {
      logger.error('sendRichMessage threw:', err);
    }
  });

  ipcMain.handle(IPC.Chat.Abort, () => {
    agent?.abort();
  });

  ipcMain.handle(IPC.Chat.Reset, () => {
    // Parallel-session semantics: "new chat" must not kill a running turn —
    // park the outgoing pair like Switch does. Killing is Abort's job.
    if (agent && currentChatId) {
      agentSessions.set(currentChatId, {
        agent,
        compactor,
        provider: currentProvider,
        model: currentModel,
        mode: currentMode,
        apiKey: currentApiKey,
      });
      pruneParked();
    } else if (agent) {
      // Chat-less agent (never persisted) — nothing to park into.
      void hooks.fire('SessionEnd', {});
      agent.reset();
    }
    agent = null;
    compactor = null;
    // Clear currentChatId so the next SendMessage triggers a fresh session.
    currentChatId = null;
    saveAppSettings({ lastActiveChatId: null });
    // SessionStart will fire when the next ensureAgent() runs on SendMessage.
  });

  /**
   * Record what this chat is actually running with.
   *
   * `chats` has carried `provider`, `model` and `mode` since the schema was
   * written, and the cold-switch path below reads all three back — "restore
   * provider/model/mode from the session row", guarded by `if (session.mode)`.
   * Every one of them was NULL, because `ChatPersistence.updateChat` was built,
   * its statement prepared, and never called by anything. Measured on this
   * machine's own database: ten chats, ten nulls.
   *
   * So the restore was dead code that silently did nothing, and coming back to
   * a chat you had run in plan mode on one model put you in whatever mode and
   * model you had used last somewhere else — with that chat's transcript in
   * front of you and nothing on screen saying so. It only shows on a COLD
   * switch, which is why it survived: within the six-session LRU the parked
   * instance carries its own settings and everything looks right.
   *
   * `updateChat` COALESCEs, so a null field leaves the stored one alone.
   */
  function persistSessionMeta(): void {
    if (!chatPersistence || !currentChatId) return;
    try {
      chatPersistence.updateChat(currentChatId, {
        provider: currentProvider,
        model: currentModel,
        mode: currentMode,
      });
    } catch {
      /* the chat may have just been deleted; losing this is not worth a throw */
    }
  }

  ipcMain.handle(IPC.Chat.ChangeMode, (_e, mode: ModeId) => {
    currentMode = mode;
    // Manual override — disable workspace override so a subsequent workspace
    // switch doesn't silently revert the user's explicit choice this session.
    wsOverrideActive = false;
    if (agent) {
      agent.updateDeps({
        mode: getMode(mode),
        tools: toolsForMode(getMode(mode))
      });
    }
    persistSessionMeta();
    fireSessionChanged();
  });

  ipcMain.handle(IPC.Chat.ChangeModel, (_e, provider: ProviderId, model: string) => {
    // The one place a human chooses. Refusing here is what keeps the
    // status line from naming a model every send would reject; the throw
    // reaches `/model`'s own catch and the picker's.
    const refused = modelRefusal(provider, model, orgPolicy);
    if (refused) throw new Error(refused);
    currentProvider = provider;
    currentModel = model;
    // Manual override — disable workspace override.
    wsOverrideActive = false;
    // Force agent + compactor rebuild on next send so the new key/model takes effect.
    if (currentChatId) agentSessions.delete(currentChatId);
    agent = null;
    compactor = null;
    // Persist so the choice survives an app restart. Best-effort — failures
    // are silent inside saveAppSettings. appSettings is the GLOBAL last-used;
    // the chat row is what this conversation itself ran with, and the cold
    // switch reads that one.
    saveAppSettings({ lastProvider: provider, lastModel: model });
    persistSessionMeta();
    fireSessionChanged();
  });

  // -------------------------------------------------------------------------
  // Context engineering IPC
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC.Context.GetBreakdown, () => {
    if (!compactor) return null;
    return compactor.buildBreakdown();
  });

  ipcMain.handle(IPC.Context.CompactRequest, async (_e, req: CompactRequest) => {
    if (!compactor) return null;
    try {
      return await compactor.compact(req);
    } catch (err) {
      logger.error('compact request failed:', err);
      return null;
    }
  });

  ipcMain.handle(
    IPC.Context.SetSectionMuted,
    (_e, sectionId: string, muted: boolean) => {
      compactor?.setSectionMuted(sectionId, muted);
    }
  );

  // -------------------------------------------------------------------------
  // Composer — multi-file plan approval
  // -------------------------------------------------------------------------

  ipcMain.handle(IPC.Composer.Response, (_e, payload: ComposerResponsePayload) => {
    composerQueue.resolve(payload.id, payload.decision);
  });

  // -------------------------------------------------------------------------
  // Edit-and-resubmit — truncate agent history at messageIndex, re-run
  // -------------------------------------------------------------------------

  ipcMain.handle(
    IPC.Chat.EditAndResubmit,
    async (_e, messageIndex: number, newText: string): Promise<void> => {
      const ready = await ensureAgent();
      if (!ready.ok) {
        broadcast({ type: 'error', message: agentBlockMessage(ready.block) });
        return;
      }
      const a = ready.agent;
      // Walk agent.history to find the Nth user-role entry (0-based messageIndex)
      // and keep only what precedes it, then re-run with newText. Tool_result
      // frames are role:'user' too — skip them so the count matches the
      // renderer's turn index (which only counts authored user messages).
      const history = [...a.getHistory()];
      let userCount = -1;
      let sliceEnd = 0;
      for (let i = 0; i < history.length; i++) {
        const msg = history[i]!;
        if (msg.role === 'user' && !isToolResultFrame(msg.content)) {
          userCount++;
          if (userCount === messageIndex) {
            sliceEnd = i;
            break;
          }
        }
      }
      a.replaceHistory(history.slice(0, sliceEnd));
      try {
        await a.sendMessage(newText);
      } catch (err) {
        logger.error('editAndResubmit threw:', err);
      }
    }
  );

  // -------------------------------------------------------------------------
  // Checkpoint rewind — files AND transcript back to one turn
  // -------------------------------------------------------------------------

  /**
   * Restoring files alone left the conversation describing work that no
   * longer exists on disk: the agent's own history still claimed the edits,
   * so its next turn reasoned from a tree that had been rolled out from under
   * it. A checkpoint rewind moves all three together — snapshot, stored
   * transcript, and the live agent's in-memory history.
   */
  ipcMain.handle(
    IPC.Chat.RewindTo,
    async (_e, userTurnIndex: number): Promise<import('@shared/types').CheckpointRewindResult> => {
      const base = { ok: false, restored: 0, deleted: 0, truncated: false } as const;
      if (!currentChatId || !chatPersistence) return { ...base, reason: 'no-chat' };
      if (agent?.isRunning()) return { ...base, reason: 'busy' };
      const snapshot = snapshotStore?.getByTurn(currentChatId, userTurnIndex, 'checkpoint');
      if (!snapshot) return { ...base, reason: 'no-snapshot' };
      try {
        /**
         * Capture the tree before overwriting it.
         *
         * This is the most destructive of the four restore paths — it rolls
         * the files back AND truncates the transcript — and it was the only
         * one with nothing to return to. The transcript half is the point of
         * the action and is not meant to come back; the FILE half is what a
         * person regrets, and a plain snapshot makes it reachable again
         * through `/restore` and the timeline.
         *
         * A capture that fails does not block the rewind. It is a safety net,
         * and refusing an action the user confirmed because the net could not
         * be hung is the wrong trade.
         *
         * `Date.now()` as the turn index, which is what `Snapshots.Capture`
         * already does for a capture that is not a turn. It matters twice:
         * `enforceLimit` evicts by `turn_index ASC`, so stamping this with the
         * index being rewound TO would make the safety net the FIRST thing
         * dropped at the 50-cap — and `getByTurn` keys on (chat, index, kind),
         * so it would sit on top of the undo/redo snapshot for that turn. The
         * tree it holds is the one at the tip, not at the target.
         */
        await snapshotStore!.capture(currentChatId, Date.now(), 'turn').catch(() => undefined);
        const restored = await snapshotStore!.restore(snapshot.id);
        const truncated = chatPersistence.truncateFromUserTurn(currentChatId, userTurnIndex);
        if (agent) {
          // Same walk the edit-and-resubmit path uses: authored user messages
          // only, so tool_result frames don't shift the index.
          const history = [...agent.getHistory()];
          let userCount = -1;
          let sliceEnd = history.length;
          for (let i = 0; i < history.length; i++) {
            const msg = history[i]!;
            if (msg.role === 'user' && !isToolResultFrame(msg.content)) {
              userCount++;
              if (userCount === userTurnIndex) {
                sliceEnd = i;
                break;
              }
            }
          }
          agent.replaceHistory(history.slice(0, sliceEnd));
        }
        return {
          ok: true,
          restored: restored.restored,
          deleted: restored.deleted,
          truncated
        };
      } catch (err) {
        logger.error('rewindTo failed:', err);
        return { ...base, reason: 'error' };
      }
    }
  );

  // -------------------------------------------------------------------------
  // Fork — duplicate the current chat up through a given turn index
  // -------------------------------------------------------------------------

  // Message a background session without switching to it — the missing half
  // of parallel sessions. Plain text only by design: the full enrichment
  // pipeline (@mentions, auto-context, scope, hooks) belongs to the active
  // session's dispatch; background nudges are quick steering instructions.
  function sendToSession(chatId: string, text: string): { ok: boolean; queued: boolean; error?: string } {
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, queued: false, error: 'Empty message.' };
    if (chatId === currentChatId) {
      void dispatchUserText(trimmed);
      return { ok: true, queued: false };
    }
    const parked = agentSessions.get(chatId);
    if (!parked) {
      return { ok: false, queued: false, error: 'Session is not live — open it first.' };
    }
    if (runningChats.has(chatId)) {
      const queued = parked.agent.enqueueUserInput(trimmed);
      return queued
        ? { ok: true, queued: true }
        : { ok: false, queued: false, error: 'Turn just ended — open the chat and send normally.' };
    }
    void parked.agent.sendMessage(trimmed).catch((err) => {
      logger.error('SendTo background turn failed:', err);
    });
    return { ok: true, queued: false };
  }

  ipcMain.handle(
    IPC.ChatSessions.SendTo,
    (_e, chatId: string, text: string): { ok: boolean; queued: boolean; error?: string } =>
      sendToSession(chatId, text)
  );

  // The `sessions` tool's view: what the sidebar knows, in the model's hands.
  const sessionControl: SessionControl = {
    get current() {
      return currentChatId;
    },
    list(limit) {
      if (!chatPersistence) return [];
      return chatPersistence
        .listAllChats(limit)
        .filter((c) => !c.archived)
        .map((c) => ({
          id: c.id,
          title: c.title,
          updated: c.updated,
          workspaceName: c.workspaceId ? (projectForWorkspaceId(c.workspaceId)?.name ?? null) : null,
          running: runningChats.has(c.id),
          messageCount: c.messageCount,
        }));
    },
    resolve(prefix) {
      if (!chatPersistence) return null;
      const all = chatPersistence.listAllChats(500);
      const exact = all.find((c) => c.id === prefix);
      if (exact) return exact.id;
      const hits = all.filter((c) => c.id.startsWith(prefix));
      return hits.length === 1 ? hits[0]!.id : null;
    },
    read(chatId, turns) {
      if (!chatPersistence) return [];
      const history = chatPersistence.loadHistory(chatId);
      const out: Array<{ role: 'user' | 'assistant'; text: string; tools?: string[] }> = [];
      for (const m of history) {
        if (m.role !== 'user' && m.role !== 'assistant') continue;
        const blocks: Array<Record<string, unknown>> =
          typeof m.content === 'string'
            ? [{ type: 'text', text: m.content }]
            : (m.content as unknown as Array<Record<string, unknown>>);
        const text = blocks
          .filter((b) => b['type'] === 'text' && typeof b['text'] === 'string')
          .map((b) => b['text'] as string)
          .join('\n')
          .trim();
        const tools = blocks
          .filter((b) => b['type'] === 'tool_use' && typeof b['name'] === 'string')
          .map((b) => b['name'] as string);
        // A tool_result frame is a user message with no words of the user's.
        if (!text && tools.length === 0) continue;
        if (m.role === 'user' && !text) continue;
        out.push({ role: m.role, text, ...(tools.length > 0 ? { tools } : {}) });
      }
      return out.slice(-turns);
    },
    search(query, limit) {
      if (!chatPersistence) return [];
      const titles = new Map(chatPersistence.listAllChats(500).map((c) => [c.id, c.title] as const));
      return chatPersistence
        .searchChats(query, limit)
        .map((h) => ({ chatId: h.chatId, title: titles.get(h.chatId) ?? '(untitled)', snippet: h.snippet }));
    },
    async send(chatId, text) {
      return sendToSession(chatId, text);
    },
  };

  ipcMain.handle(
    IPC.ChatSessions.AbortSession,
    (_e, chatId: string): { ok: boolean; error?: string } => {
      // The active session's stop button uses IPC.Chat.Abort; this is its
      // sidebar-row counterpart for a running BACKGROUND session.
      if (chatId === currentChatId) {
        agent?.abort();
        return { ok: true };
      }
      const parked = agentSessions.get(chatId);
      if (!parked) return { ok: false, error: 'Session is not live.' };
      if (!runningChats.has(chatId)) return { ok: false, error: 'Session is not running.' };
      parked.agent.abort();
      return { ok: true };
    }
  );

  ipcMain.handle(
    IPC.Chat.Fork,
    (_e, throughMessageIndex: number): string | null => {
      if (!chatPersistence || !currentChatId) return null;
      // Map renderer turn index → DB position. loadHistory returns messages in
      // insertion order; count to the (throughMessageIndex)th authored user
      // message — skipping the tool_result frames the agent loop interleaves —
      // and fork everything up to and including that position.
      const allHistory = chatPersistence.loadHistory(currentChatId);
      let userCount = -1;
      let inclusivePos = 0;
      for (let i = 0; i < allHistory.length; i++) {
        const msg = allHistory[i]!;
        if (msg.role === 'user' && !isToolResultFrame(msg.content)) {
          userCount++;
          if (userCount === throughMessageIndex) {
            inclusivePos = i + 1;
            break;
          }
        }
      }
      if (inclusivePos === 0) return null;
      // Build the fork manually with the public API to avoid touching
      // persistence internals — create a new session and re-append the
      // first `inclusivePos` messages from the source chat.
      const src = chatPersistence.getChat(currentChatId);
      if (!src) return null;
      const forked = chatPersistence.createChat(src.workspaceId, `${src.title} (fork)`);
      const msgSlice = allHistory.slice(0, inclusivePos);
      for (const msg of msgSlice) {
        chatPersistence.appendMessage(forked.id, msg.role as 'user' | 'assistant', msg.content);
      }
      return forked.id;
    }
  );

  // -------------------------------------------------------------------------
  // File system dialogs
  // -------------------------------------------------------------------------

  ipcMain.handle(
    IPC.Fs.SaveFileDialog,
    async (_e, defaultName: string, content: string) => {
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        defaultPath: defaultName,
        filters: [
          { name: 'Markdown', extensions: ['md'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      });
      if (canceled || !filePath) return { saved: false };
      await fs.writeFile(filePath, content, 'utf-8');
      return { saved: true, filePath };
    }
  );

  // -------------------------------------------------------------------------
  // Chat sessions — SQLite-backed multi-session persistence
  // -------------------------------------------------------------------------

  function broadcastSessionChanged(session: ChatSession): void {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.ChatSessions.Changed, session);
    }
  }

  function broadcastSessionRemoved(chatId: string): void {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.ChatSessions.Removed, chatId);
    }
  }

  ipcMain.handle(
    IPC.ChatSessions.List,
    (_e, workspaceId: string | null): ChatSession[] => {
      if (!chatPersistence) return [];
      // null → cross-workspace listing for the Hub sidebar; specific id →
      // legacy per-workspace listing kept for compatibility.
      if (workspaceId === null) return chatPersistence.listAllChats();
      return chatPersistence.listChats(workspaceId);
    }
  );

  ipcMain.handle(
    IPC.ChatSessions.Create,
    async (): Promise<ChatSession | null> => {
      if (!chatPersistence) return null;
      // Park the old session (a running turn keeps going in the background)
      // instead of ending it — creating a new chat no longer kills work.
      if (agent && currentChatId) {
        agentSessions.set(currentChatId, {
          agent,
          compactor,
          provider: currentProvider,
          model: currentModel,
          mode: currentMode,
          apiKey: currentApiKey,
        });
        pruneParked();
      }
      agent = null;
      compactor = null;
      // Derive the workspace id from the bound root — the single source of
      // truth, identical to ensureChatSession. Earlier callers passed the
      // workspace PATH here, which got stored verbatim as workspace_id: it
      // matched no project (a hash) AND was truthy (so it failed the flat
      // Chats `!workspaceId` filter), making the new chat invisible. Empty
      // string is the canonical project-less id.
      // A sandbox belongs to the chat that made it. Creating a new chat
      // while one is bound detaches, so the new chat starts project-less and
      // gets its own folder on its first tool instead of the previous chat's.
      if (workspace.isScratchPath(workspace.getRoot())) workspace.clearRoot();
      const root = workspace.getRoot();
      const wid = root ? workspaceIdFromPath(root) : '';
      const session = chatPersistence.createChat(wid);
      currentChatId = session.id;
      return session;
    }
  );

  /**
   * The root follows the chat. A chat bound to a repository brings that
   * repository; a project-less chat brings its own sandbox when it has made
   * one, and detaches otherwise so it does not inherit another chat's.
   */
  function rebindRootFor(session: ChatSession): void {
    const current = workspace.getRoot();
    if (session.workspaceId) {
      const project = projectForWorkspaceId(session.workspaceId);
      if (project?.workspaceRoot && project.workspaceRoot !== current) workspace.setRoot(project.workspaceRoot);
      return;
    }
    const sandbox = workspace.sessionRoot(session.id);
    if (existsSync(sandbox)) {
      if (sandbox !== current) workspace.setRoot(sandbox);
    } else if (workspace.isScratchPath(current)) {
      workspace.clearRoot();
    }
  }

  /**
   * Bind this chat, and say what the caller has to do about a turn still in
   * flight. It used to BROADCAST that instead — a synthetic `turn-started`
   * plus every assistant word since the last user message — while the renderer
   * was painting the same conversation from the database on its own clock. The
   * database already holds each committed iteration of a running turn, so the
   * replay duplicated all of it under a second turn head, and when the
   * broadcast did not come at all (the `running` set is fed by events, not by
   * the agent) the reader was left with the finish card and the diff of a turn
   * that had not finished (user report 2026-09-19).
   *
   * An answer cannot race the paint. `running` is the agent's own word and
   * `partial` is the one iteration nothing has written down yet.
   */
  ipcMain.handle(
    IPC.ChatSessions.Switch,
    async (_e, chatId: string): Promise<{ running: boolean; partial: string }> => {
    const idle = { running: false, partial: '' };
    if (!chatPersistence) return idle;
    const session = chatPersistence.getChat(chatId);
    if (!session) return idle;

    // Park the outgoing pair instead of killing it — a running turn keeps
    // streaming in the background; its chatId-stamped events feed the
    // sidebar dot. No SessionEnd hook: the session didn't end.
    if (agent && currentChatId) {
      agentSessions.set(currentChatId, {
        agent,
        compactor,
        provider: currentProvider,
        model: currentModel,
        mode: currentMode,
        apiKey: currentApiKey,
      });
    }
    agent = null;
    compactor = null;

    currentChatId = chatId;
    saveAppSettings({ lastActiveChatId: chatId });
    rebindRootFor(session);

    const parked = agentSessions.get(chatId);
    if (parked) {
      // Re-adopt the live instance — its in-memory history IS the truth
      // (mid-turn state included), so no replay. Its own settings win over
      // whatever the session row recorded.
      agent = parked.agent;
      compactor = parked.compactor;
      currentProvider = parked.provider;
      currentModel = parked.model;
      currentMode = parked.mode;
      currentApiKey = parked.apiKey;
      fireSessionChanged();
      const running = agent.isRunning();
      const partial = running ? agent.getPartialText() : '';
      pruneParked();
      publishContextUsage();
      return { running, partial };
    }

    // Cold switch — restore provider/model/mode from the session row, then
    // rebuild the agent. The transcript comes back with it: `ensureAgent`
    // replays the persisted history for `currentChatId` at construction, so
    // there is exactly one place that decides what a fresh agent remembers.
    if (session.provider) currentProvider = session.provider as ProviderId;
    if (session.model) currentModel = session.model;
    if (session.mode) currentMode = session.mode as ModeId;

    await ensureAgent();
    pruneParked();
    publishContextUsage();
    return idle;
  }
  );

  /**
   * Tell the renderer how full THIS session's context is.
   *
   * The gauge follows a broadcast that only fires while a turn runs, so after
   * a switch it went on showing the previous chat's percentage — a fresh
   * conversation reading 39% full (user screenshots 2026-09-14). A switch is
   * exactly when that number changes, so it is said here.
   */
  function publishContextUsage(): void {
    if (!compactor || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(IPC.Context.UsageUpdate, compactor.buildBreakdown());
  }

  function removeChatSession(chatId: string): void {
    if (!chatPersistence) return;
    // Purge this chat's snapshot blobs BEFORE the chats→snapshots cascade drops
    // the rows — the cascade frees rows, not the content-addressed blobs on disk.
    snapshotStore?.purgeChat(chatId);
    chatPersistence.deleteChat(chatId);
    // Kill any live/parked instance for the deleted chat (background too).
    const parked = agentSessions.get(chatId);
    if (parked) {
      parked.agent.abort();
      parked.agent.reset();
      agentSessions.delete(chatId);
    }
    runningChats.delete(chatId);
    if (currentChatId === chatId) {
      agent?.reset();
      agent = null;
      compactor = null;
      currentChatId = null;
    }
    broadcastSessionRemoved(chatId);
  }

  ipcMain.handle(IPC.ChatSessions.Delete, (_e, chatId: string): void => {
    removeChatSession(chatId);
  });

  // Deleting a repository takes its conversations with it. Without this the
  // rows survived with a workspace_id nothing resolved any more, so the whole
  // project's history reappeared under Chats — a folder the user removed,
  // still on screen as a pile of loose sessions (user report 2026-09-14).
  // Same path as deleting one chat, so a running turn is aborted and the
  // sidebar hears about every removal.
  setProjectChatSweeper((workspaceId) => {
    if (!chatPersistence) return 0;
    const sessions = chatPersistence.listChats(workspaceId, 100000);
    for (const session of sessions) removeChatSession(session.id);
    return sessions.length;
  });

  ipcMain.handle(IPC.ChatSessions.Rename, (_e, chatId: string, title: string): void => {
    if (!chatPersistence) return;
    chatPersistence.updateChat(chatId, { title });
    const updated = chatPersistence.getChat(chatId);
    if (updated) broadcastSessionChanged(updated);
  });

  ipcMain.handle(IPC.ChatSessions.SetArchived, (_e, chatId: string, archived: boolean): void => {
    if (!chatPersistence) return;
    chatPersistence.setArchived(chatId, !!archived);
    const updated = chatPersistence.getChat(chatId);
    if (updated) broadcastSessionChanged(updated);
  });

  // Markdown export — flattens chat turns into a portable transcript with
  // YAML frontmatter (title / model / created) and `## User` / `## Assistant`
  // section headers. Tool calls render as fenced code blocks with the tool
  // name as the language tag. Used by the chat-strip context menu and the
  // /export-markdown slash command.
  ipcMain.handle(
    IPC.ChatSessions.ExportMarkdown,
    (_e, chatId: string): string => {
      if (!chatPersistence) return '';
      const session = chatPersistence.getChat(chatId);
      if (!session) return '';
      const history = chatPersistence.loadHistory(chatId);

      const created = new Date(session.created).toISOString();
      const lines: string[] = [
        '---',
        `title: ${JSON.stringify(session.title)}`,
        `provider: ${session.provider ?? 'unknown'}`,
        `model: ${session.model ?? 'unknown'}`,
        `created: ${created}`,
        `messages: ${history.length}`,
        '---',
        '',
        `# ${session.title}`,
        ''
      ];

      for (const msg of history) {
        const role = msg.role === 'user' ? '## User' : '## Assistant';
        lines.push(role, '');
        for (const block of msg.content) {
          if (typeof block === 'string') {
            lines.push(block, '');
            continue;
          }
          const b = block as { type?: string; text?: string; name?: string; input?: unknown; content?: unknown };
          switch (b.type) {
            case 'text':
              lines.push(b.text ?? '', '');
              break;
            case 'tool_use':
              lines.push(
                '```' + (typeof b.name === 'string' ? b.name : 'tool_use'),
                JSON.stringify(b.input ?? {}, null, 2),
                '```',
                ''
              );
              break;
            case 'tool_result': {
              const content = typeof b.content === 'string'
                ? b.content
                : JSON.stringify(b.content ?? '', null, 2);
              lines.push('```text', content, '```', '');
              break;
            }
            case 'image':
              lines.push('_(image attachment)_', '');
              break;
            default:
              lines.push('```json', JSON.stringify(block, null, 2), '```', '');
          }
        }
      }
      return lines.join('\n');
    }
  );

  ipcMain.handle(IPC.ChatSessions.GetLastActive, (): string | null => {
    if (!chatPersistence) return null;
    const id = loadAppSettingsSync().lastActiveChatId ?? null;
    if (!id) return null;
    // Only return ids that still resolve to a stored chat — otherwise the
    // renderer would chase a deleted session and end up at a 404.
    const exists = chatPersistence.getChat(id);
    return exists ? id : null;
  });

  ipcMain.handle(
    IPC.ChatSessions.Search,
    (_e, query: string, limit?: number): import('@shared/types').ChatSearchHit[] => {
      if (!chatPersistence) return [];
      return chatPersistence.searchChats(query, limit ?? 30);
    }
  );

  ipcMain.handle(
    IPC.ChatSessions.GetHistory,
    (_e, chatId: string): import('@shared/types').HistoryTurn[] => {
      if (!chatPersistence) return [];
      const messages = chatPersistence.loadHistory(chatId);
      const turns: import('@shared/types').HistoryTurn[] = [];
      // Replay metadata (ui_meta): rich tool displays keyed by tool_use_id.
      const toolDisplays = new Map<string, import('@shared/types').ToolDisplay>();
      for (const m of chatPersistence.loadUiMeta(chatId)) {
        if (m.scope === 'tool') {
          toolDisplays.set(m.key, m.payload as import('@shared/types').ToolDisplay);
        }
      }
      // Tracks the most recent assistant turn so the tool_result frame
      // that follows it (stored as role:'user') can back-fill each call's
      // raw output + error status.
      let lastAssistant: import('@shared/types').HistoryTurn | undefined;

      // Body builders — mirror the live reducer's pushTextBlock/pushToolBlock
      // so a reloaded turn interleaves text ↔ tool groups exactly as it
      // streamed. Folding the next assistant message's blocks through the same
      // helpers also coalesces tool groups across merged tool-iteration rows
      // (tools→tools merge when no text intervenes), matching live grouping.
      type Block = import('@shared/types').HistoryTurnBlock;
      const pushText = (body: Block[], text: string): void => {
        if (!text) return;
        const last = body[body.length - 1];
        if (last && last.kind === 'text') last.text += text;
        else body.push({ kind: 'text', text });
      };
      const pushTool = (body: Block[], id: string): void => {
        const last = body[body.length - 1];
        if (last && last.kind === 'tools') last.ids.push(id);
        else body.push({ kind: 'tools', ids: [id] });
      };
      for (const m of messages) {
        // User messages are stored as either plain strings (text-only
        // sends) or block arrays — rich sends with images, or the pure
        // tool_result frame the agent loop appends after running tools.
        const blocks = typeof m.content === 'string'
          ? [{ type: 'text' as const, text: m.content }]
          : m.content;
        if (m.role === 'user') {
          // Back-fill tool results onto the preceding assistant turn.
          for (const b of blocks) {
            if (b.type !== 'tool_result') continue;
            const call = lastAssistant?.toolCalls?.find((c) => c.id === b.tool_use_id);
            if (call) {
              call.result = flattenToolResultContent(b.content);
              call.isError = b.is_error === true;
            }
          }
          const userText = blocks
            .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
            .map((b) => b.text)
            .join('\n');
          const userImages = blocks
            .filter(
              (b): b is { type: 'image'; source: { type: 'base64'; media_type: string; data: string } } =>
                b.type === 'image'
            )
            .map((b) => ({ mediaType: b.source.media_type, base64: b.source.data }));
          // A pure tool-result frame carries no user text — nothing to
          // surface as its own turn once the results are back-filled. An
          // attachment on its own IS a turn, though: the reader sent
          // something.
          if (userText.trim() || userImages.length > 0) {
            turns.push({
              kind: 'user',
              text: userText,
              ...(userImages.length > 0 ? { images: userImages } : {}),
            });
          }
        } else if (m.role === 'assistant') {
          const text = blocks
            .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
            .map((b) => b.text)
            .join('\n');
          const thinking = blocks
            .filter((b): b is { type: 'thinking'; text: string } => b.type === 'thinking')
            .map((b) => b.text)
            .join('\n');
          const toolCalls = blocks
            .filter(
              (
                b
              ): b is { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } =>
                b.type === 'tool_use'
            )
            .map((b) => ({
              id: b.id,
              name: b.name,
              input: b.input ?? {},
              ...(toolDisplays.has(b.id) ? { display: toolDisplays.get(b.id) } : {}),
            }));
          // Exact streamed order: thinking, text and tool_use in place. A turn
          // that reasons, acts, then reasons again keeps both reasoning runs
          // where they happened; collapsing them into one leading block, as
          // this used to, showed the second thought before the tool that
          // prompted it.
          const msgBody: Block[] = [];
          for (const b of blocks) {
            if (b.type === 'text') pushText(msgBody, b.text);
            else if (b.type === 'tool_use') pushTool(msgBody, b.id);
            else if (b.type === 'thinking' && b.text) {
              msgBody.push({ kind: 'thinking', text: b.text });
            }
          }
          // Merge consecutive assistant messages — the agent loop's tool
          // iterations are stored as separate assistant rows separated only by
          // pure tool_result frames (which push no user turn). Folding them into
          // ONE turn matches the live grouping, so a reloaded session shows the
          // same single activity block instead of N split think/tool rows.
          const prev = turns[turns.length - 1];
          if (prev && prev.kind === 'assistant') {
            if (text) prev.text = prev.text ? `${prev.text}\n${text}` : text;
            if (thinking) prev.thinking = prev.thinking ? `${prev.thinking}\n${thinking}` : thinking;
            if (toolCalls.length > 0) prev.toolCalls = [...(prev.toolCalls ?? []), ...toolCalls];
            // Fold this message's blocks into the running body so tool groups
            // coalesce across the iteration boundary exactly like live.
            const body = (prev.body ??= []);
            for (const blk of msgBody) {
              if (blk.kind === 'text') pushText(body, blk.text);
              else if (blk.kind === 'thinking') body.push(blk);
              else for (const id of blk.ids) pushTool(body, id);
            }
            lastAssistant = prev;
          } else {
            const turn: import('@shared/types').HistoryTurn = {
              kind: 'assistant',
              text,
              thinking: thinking || undefined,
              toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
              body: msgBody.length > 0 ? msgBody : undefined,
            };
            turns.push(turn);
            lastAssistant = turn;
          }
        }
      }
      return turns;
    }
  );

  ipcMain.handle(
    IPC.ChatSessions.GenerateTitle,
    async (_e, chatId: string): Promise<string | null> => {
      if (!chatPersistence) return null;
      const history = chatPersistence.loadHistory(chatId);
      if (history.length === 0) return null;

      const fast = await resolveFastModel();
      if (!fast) return null;

      // Text-bearing turns only — tool_use / tool_result frames carry no prose
      // and would feed the titler empty lines on a tool-heavy conversation.
      const textTurns = history
        .map((m) => {
          const text =
            typeof m.content === 'string'
              ? m.content
              : (m.content as Array<{ type: string; text?: string }>)
                  .filter((b) => b.type === 'text')
                  .map((b) => b.text ?? '')
                  .join(' ');
          return { role: m.role, text: text.trim() };
        })
        .filter((t) => t.text.length > 0);
      if (textTurns.length === 0) return null;
      const snippet = textTurns
        .slice(-4)
        .map((t) => `${t.role}: ${t.text.slice(0, 300)}`)
        .join('\n');

      let title: string | null = null;
      try {
        const stream = streamWithRetry(() => fast.fastProvider.stream(
          {
            model: fast.fastModel,
            system:
              TITLE_SYSTEM,
            messages: [
              {
                role: 'user',
                content: buildTitlePrompt(snippet)
              }
            ],
            tools: [],
            toolChoice: { type: 'none' }
          },
          fast.fastApiKey
        ));
        const parts: string[] = [];
        for await (const chunk of stream) {
          if (chunk.type === 'text-delta') parts.push(chunk.text);
        }
        title =
          parts
            .join('')
            .trim()
            .replace(/^["']|["']$/g, '')
            .slice(0, 80) || null;
      } catch (err) {
        logger.warn('GenerateTitle stream failed:', err);
        return null;
      }

      if (title) {
        chatPersistence.updateChat(chatId, { title });
        const updated = chatPersistence.getChat(chatId);
        if (updated) broadcastSessionChanged(updated);
      }
      return title;
    }
  );

  // -------------------------------------------------------------------------
  // AI authorship — walk all persisted messages for tool calls touching a file
  // -------------------------------------------------------------------------

  ipcMain.handle(
    IPC.Chat.GetAIAuthorshipForFile,
    (_e, filePath: string): FileAuthorship => {
      const root = workspace.getRoot();
      // No root means no workspace id to scope by, and searching every
      // workspace is what made this answer wrong. Say nothing rather than
      // say another project's writes.
      if (!chatPersistence || !root) {
        return { path: filePath, answered: false, writes: [] };
      }
      const relPath = path.isAbsolute(filePath)
        ? path.relative(root, filePath).replace(/\\/g, '/')
        : filePath.replace(/\\/g, '/');
      return {
        path: relPath,
        answered: true,
        writes: chatPersistence.getFileWrites(workspaceIdFromPath(root), relPath)
      };
    }
  );

  return {
    subagentManager,
    backgroundManager,
    getAgent: () => agent,
    getCurrentChatId: () => currentChatId,
    /** Used by Terminal-AI to pick a fast model bound to the same provider
     *  the user already has a key for. Always returns the latest value. */
    getCurrentProvider: () => currentProvider,
    subscribeSession: (cb) => {
      sessionListeners.add(cb);
      // Fire once synchronously so subscribers get the initial state without
      // having to wait for the next ChangeMode/ChangeModel.
      try { cb({ provider: currentProvider, model: currentModel, mode: currentMode, sessionTokens: sessionInputTokens + sessionOutputTokens }); } catch { /* ignore */ }
      return () => sessionListeners.delete(cb);
    },
    subscribeToolExecuted: (cb) => {
      toolListeners.add(cb);
      return () => toolListeners.delete(cb);
    },
    restartFileWatcher: (workspaceRoot: string) => {
      fileStateWatcher.start(workspaceRoot);
      // Apply workspace-scoped provider/model/mode overrides whenever the
      // workspace changes — but only if the user hasn't manually chosen this
      // session (wsOverrideActive tracks whether a ws-driven override is live).
      // We fire-and-forget; failures are non-fatal.
      void wsSettingsLoader.load(workspaceRoot).then((wsSettings) => {
        const hadOverride = wsOverrideActive;
        const willOverride =
          !!wsSettings.defaultProvider ||
          !!wsSettings.defaultModel ||
          !!wsSettings.defaultMode;

        if (!willOverride && hadOverride) {
          // Workspace changed to one without overrides — revert to persisted.
          const persisted = loadAppSettingsSync();
          currentProvider = (persisted.lastProvider ?? 'anthropic') as ProviderId;
          currentModel = persisted.lastModel ?? 'claude-sonnet-4-6';
          currentMode = 'agent';
          wsOverrideActive = false;
          if (currentChatId) agentSessions.delete(currentChatId);
          agent = null;
          compactor = null;
          fireSessionChanged();
          return;
        }

        if (!willOverride) return;

        if (wsSettings.defaultProvider) currentProvider = wsSettings.defaultProvider;
        if (wsSettings.defaultModel) currentModel = wsSettings.defaultModel;
        if (wsSettings.defaultMode) currentMode = wsSettings.defaultMode;
        wsOverrideActive = true;
        // Rebuild agent so the new provider/model takes effect immediately.
        if (currentChatId) agentSessions.delete(currentChatId);
        agent = null;
        compactor = null;
        wsSettingsLoader.invalidate(workspaceRoot);
        fireSessionChanged();
      });
    },
    getFileStateWatcher: () => fileStateWatcher,
    collectDiagnostics: () => diagnosticsBridge.collect(),
    resolveFastModel: () => resolveFastModel(),
  };
}
