import fs from 'node:fs/promises';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';
import { parseMcpConfig } from './parse-config';

// The shared definitions, not second copies of them. Each of these agreed
// with `shared/types.ts` field for field — which is the state a duplicate is
// in right up until someone edits one side of it.
export type { MCPServerConfig, MCPServerStatus } from '@shared/types';
import type { MCPServerConfig, MCPServerStatus } from '@shared/types';

export interface McpToolMeta {
  /** Sanitized server name — safe to embed in `mcp.<server>.<tool>`. */
  serverName: string;
  /** Sanitized tool name — what the agent/provider sees. */
  toolName: string;
  /** Real tool name as the MCP server expects it on callTool. */
  originalToolName: string;
  description?: string;
  inputSchema: object;
  /** MCP tool annotations (advisory hints from the server). readOnlyHint
   *  unlocks parallel/eager execution + read-class permission treatment;
   *  destructiveHint marks the call for the approval overlay. Absent when
   *  the server doesn't declare annotations — treated conservatively. */
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

interface ServerEntry {
  client: Client;
  config: MCPServerConfig;
  status: MCPServerStatus;
  tools: McpToolMeta[];
}

const CONFIG_FILENAME = 'mcp.json';

/** process.env's values are `string | undefined`; the transport wants strings. */
function filterUndefined(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') out[k] = v;
  return out;
}

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export class MCPManager {
  private servers = new Map<string, ServerEntry>();
  /** The open project's config path, or null when no folder is open. */
  private workspaceConfigPath: string | null = null;
  /** The open project's root — what the trust gate is asked about. */
  private workspaceRoot: string | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  // ── Config persistence ────────────────────────────────────────────────────

  /** The user's own servers — the same list in every project. */
  private globalConfigPath(): string {
    return path.join(app.getPath('userData'), CONFIG_FILENAME);
  }

  private async readConfigFile(
    filePath: string,
    scope: 'global' | 'workspace'
  ): Promise<MCPServerConfig[]> {
    try {
      // parseMcpConfig guards the array shape — a valid-JSON-but-wrong-shape
      // config (e.g. the Claude-Desktop `{ mcpServers: {...} }` object) used to
      // pass JSON.parse and then crash on `.find` below.
      const parsed = parseMcpConfig(await fs.readFile(filePath, 'utf8'));
      return parsed.map((c) => ({ ...c, scope }));
    } catch {
      // File missing/unreadable — no servers from this side.
      return [];
    }
  }

  /**
   * Load global AND project config, project winning on a name clash.
   *
   * It used to load exactly one file — the project's when a folder was open,
   * otherwise userData — so a server the user installed once was invisible in
   * every other project, and installing it again wrote a second copy into
   * whatever folder happened to be open (a per-session sandbox, in the report
   * that found this: the GitHub server landed in a throwaway directory and the
   * settings tab went on offering Install, 2026-09-14).
   */
  async loadConfig(workspaceRoot?: string | null): Promise<void> {
    this.workspaceRoot = workspaceRoot ?? null;
    this.workspaceConfigPath = workspaceRoot
      ? path.join(workspaceRoot, '.vellum', CONFIG_FILENAME)
      : null;
    const globals = await this.readConfigFile(this.globalConfigPath(), 'global');
    const locals = this.workspaceConfigPath
      ? await this.readConfigFile(this.workspaceConfigPath, 'workspace')
      : [];
    const byName = new Map<string, MCPServerConfig>();
    for (const c of globals) byName.set(c.name, c);
    for (const c of locals) byName.set(c.name, c);
    const configs = [...byName.values()];
    // Remove entries no longer in config.
    for (const [name] of this.servers) {
      if (!configs.find((c) => c.name === name)) {
        await this.stop(name);
        this.servers.delete(name);
      }
    }
    // Seed status entries for all configured servers.
    for (const config of configs) {
      if (!this.servers.has(config.name)) {
        const status: MCPServerStatus = {
          name: config.name,
          state: 'disconnected',
          toolCount: 0
        };
        // We'll build the Client on start; placeholder for now.
        const client = this.buildClient(config.name);
        this.servers.set(config.name, { client, config, status, tools: [] });
      } else {
        // Update config in case it changed.
        const entry = this.servers.get(config.name)!;
        entry.config = config;
      }
    }
  }

  /**
   * Write each server back to the file it belongs to. A server with no scope
   * goes to the project when one is open (that is where the settings tab has
   * always put a hand-added server) and to the user's own config otherwise.
   * `scope` itself is never written — it describes which file the entry is in,
   * and a file that carried it would contradict itself when copied.
   */
  /**
   * Write each server back to the file it belongs to.
   *
   * An entry with no `scope` is one nobody placed — every server read off
   * disk is given one by `readConfigFile`, so the only producer is
   * `upsertServer` from the Settings form. It used to default to the OPEN
   * FOLDER, which put a hand-added server into a per-session sandbox (the
   * 2026-09-14 report, fixed then only for the catalogue route) or into a
   * repository's COMMITTED `.vellum/mcp.json` — with whatever the form's env
   * box holds, which for a stdio server is its token.
   *
   * The user's own config is the default, which is the call
   * `IPC.McpCatalog.Install` already makes explicitly and for the same reason.
   * A repository's own server is authored in the repository's file.
   */
  async saveConfig(servers: MCPServerConfig[]): Promise<void> {
    const defaultScope: 'global' | 'workspace' = 'global';
    const globals: MCPServerConfig[] = [];
    const locals: MCPServerConfig[] = [];
    for (const server of servers) {
      const { scope, ...rest } = server;
      ((scope ?? defaultScope) === 'global' ? globals : locals).push(rest as MCPServerConfig);
    }
    await this.writeConfigFile(this.globalConfigPath(), globals);
    if (this.workspaceConfigPath) {
      await this.writeConfigFile(this.workspaceConfigPath, locals);
    }
  }

  private async writeConfigFile(filePath: string, servers: MCPServerConfig[]): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(servers, null, 2), 'utf8');
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /** Count of configured servers marked enabled — used by the trust gate to
   *  decide whether an untrusted workspace needs a "run project servers?" prompt. */
  countEnabledServers(): number {
    let n = 0;
    // Only the PROJECT's servers are what the trust gate is about: they come
    // from a repository that may not be the user's. Their own global config is
    // not a thing to be warned about in every folder they open.
    for (const [, entry] of this.servers) {
      if (entry.config.enabled && entry.config.scope !== 'global') n++;
    }
    return n;
  }

  async startAll(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [name, entry] of this.servers) {
      if (entry.config.enabled) {
        promises.push(this.start(name));
      }
    }
    await Promise.allSettled(promises);
  }

  /**
   * The other half of `startAll`, for a host that ends.
   *
   * A stdio server is a spawned child holding piped streams, and nothing
   * unrefs them — so a process that started one cannot reach its own exit.
   * Measured on a local stdio server: a script that started it and ran off the
   * end was still alive at 20s and had to be killed; the same script closing
   * its servers first exited in 1s. That is the handle `vellum task`'s
   * teardown comment already claims to have accounted for, one subsystem over
   * from the background shell that first broke it.
   *
   * The desktop does not need this and does not call it: an MCP server's
   * lifetime is its stdin, so the child follows the parent down on quit
   * (checked — the child was gone three seconds after the parent exited).
   * What it cannot survive is a parent that never exits.
   */
  async stopAll(): Promise<void> {
    await Promise.allSettled([...this.servers.keys()].map((name) => this.stop(name)));
  }

  /**
   * A project's server may not run until the user has trusted the folder.
   *
   * `workspace-trust.ts` states the rule in its own header — "Everything
   * project-local that can execute code must be gated on `isTrusted(root)`"
   * — and a `.vellum/mcp.json` spawns arbitrary commands. The gate was
   * applied at ONE of the four ways in: `main/index.ts` puts a dialog in
   * front of the AUTOSTART, while `IPC.Mcp.RestartServer` (the `/mcp`
   * panel's Reconnect button, on rows the panel lists precisely because
   * `loadConfig` seeded them for an untrusted folder), `IPC.Mcp.SaveServer`
   * with `enabled: true` (its Power toggle) and `restart()` had nothing. So
   * the dialog's "Only enable them if you trust <root>" could be answered
   * with Cancel and the same capability sat one click away, unlabelled —
   * the refusal was never persisted, only the acceptance.
   *
   * This is the execute-side half of the pattern the org policy already
   * uses here: the dialog stays the consent surface, and this holds when
   * the name arrives from somewhere else. A GLOBAL server is exempt for the
   * reason `countEnabledServers` already gives — the user authored it, not
   * a repository — and so is one with no scope yet, which is a config the
   * Settings form has just handed over on its way to the user's own file.
   */
  private trustRefusal(entry: ServerEntry): string | null {
    if (!this.trustCheck) return null;
    if (entry.config.scope !== 'workspace') return null;
    if (this.trustCheck(this.workspaceRoot)) return null;
    return (
      `"${entry.config.name}" is defined by this project and runs a local command. ` +
      `Trust ${this.workspaceRoot} to enable it — reopen the folder and accept, ` +
      'or move the server to your own config.'
    );
  }

  async start(name: string): Promise<void> {
    const entry = this.servers.get(name);
    if (!entry) return;

    // Already connected.
    if (entry.status.state === 'connected') return;

    const refusal = this.trustRefusal(entry);
    if (refusal) {
      logger.warn(`[MCPManager] refused to start "${name}": workspace not trusted`);
      this.setStatus(name, { state: 'error', toolCount: 0, lastError: refusal });
      return;
    }

    this.setStatus(name, { state: 'connecting', toolCount: 0 });

    // Replace client so we get a fresh connection.
    const client = this.buildClient(name);
    entry.client = client;

    try {
      const transport = await this.buildTransport(entry.config);
      await client.connect(transport);

      // If the transport dies (server process crashes, stdio pipe
      // closes, SSE stream drops) the client's onclose fires. Without
      // this listener we kept stale 'connected' status while subsequent
      // tool calls silently 503'd. Now we flip to 'error' so
      // /pulse and the MCP status pill show the truth.
      //
      // Guard on `entry.client !== client`: stop()/restart() replaces the
      // client, and the OLD client's onclose can fire LATE (process exit is
      // async) — after start() has already connected a fresh client. Without
      // this check that stale close would wipe the tools and mark the healthy
      // new connection as 'error'. Only the entry's CURRENT client may mutate
      // its status.
      client.onclose = (): void => {
        if (entry.client !== client) return; // superseded by a newer connection
        if (entry.status.state === 'disconnected') return; // explicit stop()
        logger.warn(`[MCPManager] server "${name}" closed unexpectedly`);
        entry.tools = [];
        this.setStatus(name, {
          state: 'error',
          toolCount: 0,
          lastError: 'transport closed unexpectedly — server may have crashed',
        });
      };
      client.onerror = (err: Error): void => {
        if (entry.client !== client) return;
        logger.warn(`[MCPManager] server "${name}" error:`, err.message);
      };

      const result = await client.listTools();
      const tools: McpToolMeta[] = result.tools.map((t) => {
        const ann = (t as {
          annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
        }).annotations;
        return {
          serverName: sanitizeName(name),
          toolName: sanitizeName(t.name),
          originalToolName: t.name,
          description: t.description,
          inputSchema: t.inputSchema as object,
          ...(ann?.readOnlyHint !== undefined ? { readOnlyHint: ann.readOnlyHint } : {}),
          ...(ann?.destructiveHint !== undefined ? { destructiveHint: ann.destructiveHint } : {}),
          ...(ann?.idempotentHint !== undefined ? { idempotentHint: ann.idempotentHint } : {})
        };
      });
      entry.tools = tools;
      this.setStatus(name, { state: 'connected', toolCount: tools.length });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`[MCPManager] Failed to start "${name}":`, err);
      this.setStatus(name, { state: 'error', toolCount: 0, lastError: msg });
    }
  }

  async stop(name: string): Promise<void> {
    const entry = this.servers.get(name);
    if (!entry) return;
    // Flip status to 'disconnected' BEFORE close() so the onclose handler
    // (which fires synchronously inside close) recognises this as an explicit
    // stop and doesn't misreport it as an unexpected crash.
    entry.tools = [];
    this.setStatus(name, { state: 'disconnected', toolCount: 0 });
    try {
      await entry.client.close();
    } catch {
      // Ignore close errors.
    }
  }

  async restart(name: string): Promise<void> {
    await this.stop(name);
    await this.start(name);
  }

  // ── Tool access ───────────────────────────────────────────────────────────

  listTools(): McpToolMeta[] {
    const out: McpToolMeta[] = [];
    for (const entry of this.servers.values()) {
      if (entry.status.state === 'connected') {
        out.push(...entry.tools);
      }
    }
    return out;
  }

  /**
   * Resolve a (possibly sanitized) server name to its entry. The agent calls
   * us with the sanitized name it was advertised in listTools(), but `servers`
   * is keyed by the raw config name — so a server whose name contains spaces
   * or dots would never resolve without this fallback.
   */
  private findEntryBySanitized(serverName: string): ServerEntry | undefined {
    const direct = this.servers.get(serverName);
    if (direct) return direct;
    for (const entry of this.servers.values()) {
      if (sanitizeName(entry.config.name) === serverName) return entry;
    }
    return undefined;
  }

  async describeTool(serverName: string, toolName: string): Promise<string> {
    const entry = this.findEntryBySanitized(serverName);
    if (!entry || entry.status.state !== 'connected') {
      return `Server "${serverName}" is not connected.`;
    }
    const meta = entry.tools.find(
      (t) => t.toolName === toolName || t.toolName === sanitizeName(toolName)
    );
    return meta?.description ?? `MCP tool ${toolName} on ${serverName}`;
  }

  async callTool(
    serverName: string,
    toolName: string,
    args: Record<string, unknown>
    /**
     * `errorKind: 'exit'` means the SERVER ran the tool and answered no, which
     * is the tool working. The other two failures here — not connected, and a
     * transport that threw — are the harness's own, and carry no kind so the
     * metrics count them. Without the distinction all three were faults, and a
     * `get_issue` for an issue that does not exist was enough to put "this
     * tool fails 35% of the time here" in the system prompt.
     */
  ): Promise<{ content: string; isError?: boolean; errorKind?: 'exit' }> {
    const entry = this.findEntryBySanitized(serverName);
    if (!entry || entry.status.state !== 'connected') {
      return {
        content: `MCP server "${serverName}" is not connected.`,
        isError: true
      };
    }
    // Translate the sanitized tool name back to what the server expects.
    const meta = entry.tools.find(
      (t) => t.toolName === toolName || t.toolName === sanitizeName(toolName)
    );
    const realToolName = meta?.originalToolName ?? toolName;
    try {
      const result = await entry.client.callTool({ name: realToolName, arguments: args });
      const textParts: string[] = [];
      const isError = result.isError === true;
      type RawBlock = { type: string; text?: string; mimeType?: string };
      const blocks = result.content as RawBlock[];
      for (const block of blocks) {
        if (block.type === 'text' && typeof block.text === 'string') {
          textParts.push(block.text);
        } else if (block.type === 'image') {
          textParts.push(`[image: ${block.mimeType ?? 'unknown'}]`);
        } else {
          textParts.push(JSON.stringify(block));
        }
      }
      return {
        content: textParts.join('\n'),
        isError,
        ...(isError ? { errorKind: 'exit' as const } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { content: msg, isError: true };
    }
  }

  getStatuses(): MCPServerStatus[] {
    return Array.from(this.servers.values()).map((e) => ({ ...e.status }));
  }

  getConfigs(): MCPServerConfig[] {
    return Array.from(this.servers.values()).map((e) => ({ ...e.config }));
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private buildClient(name: string): Client {
    return new Client(
      { name: `vellum-mcp-${sanitizeName(name)}`, version: '1.0.0' },
      { capabilities: {} }
    );
  }

  /**
   * Resolve `${secret:<key>}` placeholders. A config file is a workspace file
   * — `.vellum/mcp.json` is committed — so a credential is NAMED there and
   * fetched here. An unresolvable placeholder is an error and not an empty
   * string: a server started with `Bearer ` fails with 401 and a confusing
   * message about the server instead of the missing key.
   */
  private async expandSecrets(
    values: Record<string, string> | undefined,
    serverName: string
  ): Promise<Record<string, string> | undefined> {
    if (!values) return undefined;
    const out: Record<string, string> = {};
    for (const [name, raw] of Object.entries(values)) {
      const matches = [...raw.matchAll(/\$\{secret:([^}]+)\}/g)];
      let value = raw;
      for (const m of matches) {
        const key = m[1]!;
        const secret = this.secretResolver ? await this.secretResolver(key) : null;
        if (!secret) {
          throw new Error(
            `Server "${serverName}" needs the secret "${key}", which is not set. ` +
              'Add it in Settings → MCP, or sign in to the provider it belongs to.'
          );
        }
        value = value.replace(m[0], secret);
      }
      out[name] = value;
    }
    return out;
  }

  private async buildTransport(
    config: MCPServerConfig
  ): Promise<StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport> {
    if (config.transport === 'sse' || config.transport === 'http') {
      if (!config.url) throw new Error(`"${config.name}" is a ${config.transport} server and requires a url.`);
      const headers = await this.expandSecrets(config.headers, config.name);
      const url = new URL(config.url);
      if (config.transport === 'http') {
        return new StreamableHTTPClientTransport(url, headers ? { requestInit: { headers } } : undefined);
      }
      // SSE carries headers on BOTH legs: the event stream (eventSourceInit)
      // and the POST back (requestInit). Setting only one authenticates half
      // the conversation.
      return new SSEClientTransport(
        url,
        headers
          ? {
              requestInit: { headers },
              eventSourceInit: {
                fetch: (input, init) =>
                  fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), ...headers } })
              }
            }
          : undefined
      );
    }
    if (!config.command) {
      throw new Error(`stdio server "${config.name}" requires a command.`);
    }
    const env = await this.expandSecrets(config.env, config.name);
    return new StdioClientTransport({
      command: config.command,
      args: config.args ?? [],
      // The child inherits our environment with the server's own vars layered
      // on top. Passing `env` alone hands the process an environment with no
      // PATH, which on Windows means `npx` cannot even be found — the classic
      // "server exits immediately with no output" report.
      env: { ...filterUndefined(process.env), ...(env ?? {}) }
    });
  }

  /**
   * Whether a folder has been trusted to run its own code. INJECTED, and a
   * host that sets none keeps the old behaviour exactly.
   *
   * The desktop wires `isWorkspaceTrusted` because a folder can be opened
   * there WITHOUT the user choosing it — `vellum://workspace/open` is a link
   * — and because it has a dialog to ask with. The CLI has neither: nothing
   * in `src/cli` writes the trust store, so a hard import would make every
   * workspace untrusted forever and silently drop the servers `vellum mcp
   * add` writes into `.vellum/mcp.json` by default. There, `cd`-ing into a
   * directory and running the command IS the choice of that directory.
   *
   * (`SkillLoader` takes the import directly and therefore has that problem
   * today: a workspace skill's `!`-blocks are inert on the CLI, permanently,
   * with no way to say yes. Its own decision, not this one's.)
   */
  private trustCheck: ((root: string | null) => boolean) | null = null;
  setTrustCheck(fn: (root: string | null) => boolean): void {
    this.trustCheck = fn;
  }

  /** The secret lookup used by `${secret:<key>}` — wired in main/index. */
  private secretResolver: ((key: string) => Promise<string | null>) | null = null;
  setSecretResolver(fn: (key: string) => Promise<string | null>): void {
    this.secretResolver = fn;
  }

  private setStatus(
    name: string,
    patch: { state: MCPServerStatus['state']; toolCount: number; lastError?: string }
  ): void {
    const entry = this.servers.get(name);
    if (!entry) return;
    entry.status = {
      name,
      state: patch.state,
      toolCount: patch.toolCount,
      lastError: patch.lastError
    };
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Mcp.StatusUpdate, entry.status);
    }
  }

  /** Add or replace a server config at runtime (called from IPC save handler). */
  upsertServer(config: MCPServerConfig): void {
    if (this.servers.has(config.name)) {
      this.servers.get(config.name)!.config = config;
    } else {
      this.servers.set(config.name, {
        client: this.buildClient(config.name),
        config,
        status: { name: config.name, state: 'disconnected', toolCount: 0 },
        tools: []
      });
    }
  }

  deleteServer(name: string): void {
    void this.stop(name);
    this.servers.delete(name);
  }
}
