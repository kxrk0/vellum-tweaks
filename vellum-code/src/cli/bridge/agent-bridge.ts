/**
 * agent-bridge — assembles a CLI-flavoured `Agent` instance and exposes
 * a thin surface (`submit`, `abort`, `on`, `shutdown`) the Ink REPL
 * can talk to without reaching into main-process internals directly.
 *
 * The Electron app's agent.ts works headlessly already: it only needs
 * a `WorkspaceService`, a `Provider`, the active `ModeConfig`, the
 * filtered tool list, a `TerminalRunner`, and a `DiffApprovalQueue`-
 * shaped object. Renderer events are emitted via `agent.on()` which
 * we just subscribe to and forward through.
 *
 * Phase 2 scope: streaming Q&A + multi-turn over the in-memory Agent
 * history. Persistence is wired in a follow-up commit so resume
 * works across launches.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ChatOptions, ModeId, ProviderId } from '../types';
import {
  getCliPersistence,
  workspaceIdFor,
  readLastChatId,
  writeLastChatId,
  closeCliPersistence,
} from './persistence';
import { createDiffHandler, type DiffHandler } from './diff-handler';
import { createShellRunner } from './shell-runner';

// These types come from the main-process source; we never construct
// the implementations here — just describe the shape we surface.
import type { AgentEvent } from '../../main/agent/agent';
import type { Message } from '../../main/providers/types';

const ENV_MAP: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  ollama: '',
};

const WRITE_TOOL_NAMES = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'create_directory',
  'delete_file',
  'delete_directory',
  'rename_file',
  'copy_file',
  'apply_unified_diff',
  'delete_lines',
]);

/** Subset of WorkspaceService the bridge surfaces (read-only file ops). */
export interface BridgeWorkspace {
  readFile(relPath: string): Promise<string>;
  resolvePath(relOrAbs: string): string;
}

export interface AgentBridge {
  workspace: string;
  provider: ProviderId;
  model: string;
  modeId: ModeId;
  /** Persisted chat session id (`null` when persistence couldn't open). */
  chatId: string | null;
  /** Diff approval queue — App subscribes to surface DiffPrompt overlays. */
  diff: DiffHandler;
  /** Workspace facade for slash/@-mention handlers. */
  fs: BridgeWorkspace;
  submit(text: string): Promise<void>;
  abort(): void;
  on(fn: (e: AgentEvent) => void): () => void;
  getHistory(): readonly Message[];
  reset(): Promise<void>;
  shutdown(): void;
}

/**
 * Resolve `src/main` path relative to this module — same trick the
 * single-shot `task.ts` uses.
 */
function srcMain(): string {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  return path.resolve(__dirname, '..', '..', 'main');
}

function urlForSrc(rel: string): string {
  return new URL(
    'file:///' + path.join(srcMain(), rel).replace(/\\/g, '/')
  ).href;
}

/**
 * Resolve the API key for `provider` from the conventional env var.
 * Returns the empty string for providers that don't need one (Ollama).
 * Throws a friendly message when the env var is missing.
 */
function resolveApiKey(provider: ProviderId): string {
  const envVar = ENV_MAP[provider];
  if (envVar === undefined) {
    throw new Error(
      `Unknown provider: ${provider}. Valid: anthropic openai google openrouter groq deepseek ollama`
    );
  }
  if (!envVar) return ''; // ollama
  const key = process.env[envVar];
  if (!key) {
    throw new Error(
      `Missing env var: ${envVar}. Set it to use --provider ${provider}, or pick a different provider.`
    );
  }
  return key;
}

export async function createAgentBridge(opts: ChatOptions): Promise<AgentBridge> {
  if (!opts.provider) {
    throw new Error('No provider configured. Pass --provider <id> --model <id>.');
  }
  if (!opts.model) {
    throw new Error('No model configured. Pass --provider <id> --model <id>.');
  }
  const providerId: ProviderId = opts.provider;
  const apiKey = resolveApiKey(providerId);
  const modeId: ModeId = opts.mode ?? 'agent';

  // Dynamic import — loader hook handles `.ts` extension lookup.
  const providerRegistry = await import(urlForSrc('providers/registry.ts'));
  const provider = providerRegistry.getProvider(providerId);
  if (!provider) {
    throw new Error(`Provider '${providerId}' not found in registry`);
  }

  const agentMod = await import(urlForSrc('agent/agent.ts'));
  const { Agent } = agentMod as { Agent: new (deps: unknown) => unknown };

  const modesMod = await import(urlForSrc('agent/modes.ts'));
  const mode = modesMod.getMode(modeId);
  if (!mode) throw new Error(`Unknown mode: ${modeId}`);

  const toolsMod = await import(urlForSrc('tools/registry.ts'));
  const wsMod = await import(urlForSrc('workspace/service.ts'));
  const workspace = new wsMod.WorkspaceService();
  workspace.setRoot(opts.workspace);

  // Filter tools by mode + strip browser/Monaco-bound tools that don't
  // translate to a CLI surface.
  const NON_CLI_TOOL_NAMES = new Set([
    'take_screenshot',
    'open_in_browser',
    'show_file_to_user',
    'browser_navigate',
    'browser_click',
    'browser_type',
    'browser_get_html',
    'browser_close',
  ]);
  const allTools: Array<{ definition: { name: string } }> = toolsMod.toolsForMode(mode);
  const tools = allTools.filter(
    (t) => !NON_CLI_TOOL_NAMES.has(t.definition.name)
  );

  // Diff approval queue — real stdin-driven prompt. The agent's write
  // tools call `request()`, the Ink UI surfaces a DiffPrompt overlay,
  // and the promise resolves once the user picks apply / skip / edit.
  // `ask` mode still auto-rejects (read-only intent).
  const diff = createDiffHandler();
  const diffQueue = {
    request: async (payload: {
      path: string;
      current: string;
      proposed: string;
      reason?: string;
      kind: 'create' | 'overwrite' | 'patch';
      id?: string;
    }) => {
      if (modeId === 'ask') {
        return { id: payload.id ?? 'cli-ask', decision: 'reject' as const };
      }
      const response = await diff.request({
        path: payload.path,
        current: payload.current,
        proposed: payload.proposed,
        reason: payload.reason,
        kind: payload.kind,
      });
      return {
        id: response.id,
        decision: response.decision,
        ...(response.edited !== undefined ? { edited: response.edited } : {}),
      };
    },
    resolve: () => {},
    pendingCount: () => diff.pendingCount(),
  };

  // Terminal runner — spawn+pipe-based; collects up to 256 KB of
  // combined stdout/stderr, enforces a 60s default timeout, supports
  // AbortSignal cancellation.
  const terminal = createShellRunner(workspace.getRoot() ?? process.cwd());

  // Persistence — auto-resume the workspace's last chat unless the
  // caller forced a new one. When the DB can't open (rare; permission
  // errors), keep the agent running purely in-memory.
  let persistence: ReturnType<typeof getCliPersistence> | null = null;
  let chatId: string | null = null;
  try {
    persistence = getCliPersistence();
    const workspaceId = workspaceIdFor(opts.workspace);

    if (opts.newChat) {
      chatId = persistence.createChat(workspaceId, 'CLI session').id;
    } else if (opts.resume) {
      // Resume by id-prefix — look through recent chats for a match.
      const candidates = persistence.listChats(workspaceId, 50);
      const match = candidates.find((c) => c.id.startsWith(opts.resume!));
      if (match) chatId = match.id;
      else chatId = persistence.createChat(workspaceId, 'CLI session').id;
    } else {
      const last = readLastChatId(opts.workspace);
      if (last && persistence.getChat(last)) {
        chatId = last;
      } else {
        chatId = persistence.createChat(workspaceId, 'CLI session').id;
      }
    }

    // Track provider/model on the chat row so `vellum doctor` and
    // `chat-sessions:list` see the actual session metadata.
    persistence.updateChat(chatId, {
      provider: providerId,
      model: opts.model,
      mode: modeId,
    });
  } catch {
    // Persistence is optional — never crash the bridge over a db error.
    persistence = null;
    chatId = null;
  }

  const agentDeps = {
    provider,
    apiKey,
    model: opts.model,
    mode,
    tools,
    workspace,
    mainWindow: null,
    diffQueue,
    terminal,
    chatPersistence: persistence ?? undefined,
    currentChatId: chatId ?? undefined,
  };

  type AgentLike = {
    sendMessage: (text: string) => Promise<void>;
    abort: () => void;
    reset: () => void;
    on: (fn: (e: AgentEvent) => void) => () => void;
    getHistory: () => readonly Message[];
  };
  const agent = new Agent(agentDeps) as unknown as AgentLike & {
    replaceHistory?: (m: Message[]) => void;
  };

  // Hydrate Agent history from persistence so the model sees prior turns.
  if (persistence && chatId) {
    try {
      const prior = persistence.loadHistory(chatId);
      if (prior.length > 0 && typeof agent.replaceHistory === 'function') {
        agent.replaceHistory(prior);
      }
    } catch {
      // Treat as fresh session.
    }
  }

  void WRITE_TOOL_NAMES; // suppress unused (Phase 3 will swap modes)

  const bridgeWorkspace: BridgeWorkspace = {
    readFile: (relPath) => workspace.readFile(relPath),
    resolvePath: (relOrAbs) => workspace.resolvePath(relOrAbs),
  };

  return {
    workspace: opts.workspace,
    provider: providerId,
    model: opts.model,
    modeId,
    chatId,
    diff,
    fs: bridgeWorkspace,
    submit: (text: string) => agent.sendMessage(text),
    abort: () => agent.abort(),
    on: (fn) => agent.on(fn),
    getHistory: () => agent.getHistory(),
    reset: async () => {
      agent.reset();
      if (persistence) {
        const workspaceId = workspaceIdFor(opts.workspace);
        chatId = persistence.createChat(workspaceId, 'CLI session').id;
        persistence.updateChat(chatId, {
          provider: providerId,
          model: opts.model,
          mode: modeId,
        });
      }
    },
    shutdown: () => {
      try {
        agent.abort();
      } catch {
        /* nothing to clean up beyond abort */
      }
      if (chatId) {
        try {
          writeLastChatId(opts.workspace, chatId);
        } catch {
          /* writing the sidecar is best-effort */
        }
      }
      closeCliPersistence();
    },
  };
}
