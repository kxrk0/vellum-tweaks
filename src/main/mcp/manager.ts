import fs from 'node:fs/promises';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';
import { parseMcpConfig } from './parse-config';

export interface MCPServerConfig {
  name: string;
  /** 'stdio' or 'sse'. */
  transport: 'stdio' | 'sse';
  /** stdio: executable command. */
  command?: string;
  /** stdio: args to pass to command. */
  args?: string[];
  /** stdio: additional env vars. */
  env?: Record<string, string>;
  /** sse: endpoint URL. */
  url?: string;
  enabled: boolean;
}

export interface MCPServerStatus {
  name: string;
  state: 'disconnected' | 'connecting' | 'connected' | 'error';
  toolCount: number;
  lastError?: string;
}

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

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export class MCPManager {
  private servers = new Map<string, ServerEntry>();
  private configPath: string | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  // ── Config persistence ────────────────────────────────────────────────────

  private resolveConfigPath(workspaceRoot?: string | null): string {
    if (workspaceRoot) {
      return path.join(workspaceRoot, '.vellum', CONFIG_FILENAME);
    }
    return path.join(app.getPath('userData'), CONFIG_FILENAME);
  }

  async loadConfig(workspaceRoot?: string | null): Promise<void> {
    this.configPath = this.resolveConfigPath(workspaceRoot);
    let configs: MCPServerConfig[] = [];
    try {
      // parseMcpConfig guards the array shape — a valid-JSON-but-wrong-shape
      // config (e.g. the Claude-Desktop `{ mcpServers: {...} }` object) used to
      // pass JSON.parse and then crash on `configs.find` below.
      configs = parseMcpConfig(await fs.readFile(this.configPath, 'utf8'));
    } catch {
      // File missing/unreadable — start with empty list.
      configs = [];
    }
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

  async saveConfig(servers: MCPServerConfig[]): Promise<void> {
    const p = this.configPath ?? this.resolveConfigPath(null);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(servers, null, 2), 'utf8');
    this.configPath = p;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /** Count of configured servers marked enabled — used by the trust gate to
   *  decide whether an untrusted workspace needs a "run project servers?" prompt. */
  countEnabledServers(): number {
    let n = 0;
    for (const [, entry] of this.servers) if (entry.config.enabled) n++;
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

  async start(name: string): Promise<void> {
    const entry = this.servers.get(name);
    if (!entry) return;

    // Already connected.
    if (entry.status.state === 'connected') return;

    this.setStatus(name, { state: 'connecting', toolCount: 0 });

    // Replace client so we get a fresh connection.
    const client = this.buildClient(name);
    entry.client = client;

    try {
      const transport = this.buildTransport(entry.config);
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
  ): Promise<{ content: string; isError?: boolean }> {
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
      return { content: textParts.join('\n'), isError };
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

  private buildTransport(
    config: MCPServerConfig
  ): StdioClientTransport | SSEClientTransport {
    if (config.transport === 'sse') {
      if (!config.url) throw new Error(`SSE server "${config.name}" requires a url.`);
      return new SSEClientTransport(new URL(config.url));
    }
    if (!config.command) {
      throw new Error(`stdio server "${config.name}" requires a command.`);
    }
    return new StdioClientTransport({
      command: config.command,
      args: config.args ?? [],
      env: config.env
    });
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
