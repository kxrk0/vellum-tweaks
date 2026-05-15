import http from 'node:http';
import { URL } from 'node:url';
import { app } from 'electron';
import type { Server } from 'node:http';
import type { ChatPersistence } from '../persistence/chat-store';
import type { WorkspaceService } from '../workspace/service';
import type { GitService } from '../git/service';
import type { SpendManager } from '../spend/spend-manager';
import type { ApiServerStatus } from '@shared/types';
import { logger } from '../core/logger';

/**
 * Local HTTP API server — Phase B "vellum serve" foundation.
 *
 * v1 scope: read-only JSON endpoints, localhost-only binding (127.0.0.1),
 * no auth (security boundary is the loopback interface). Designed for
 * local scripting, status dashboards, IDE integrations.
 *
 * Routes:
 *   GET  /v1/status     → { ok, version, port, startedAt }
 *   GET  /v1/workspace  → { root, branch?, dirty? }
 *   GET  /v1/chats      → ChatSession[] for active workspace
 *   GET  /v1/chats/:id  → { session, messageCount, lastUpdated }
 *   GET  /v1/spend      → SpendStatus
 *
 * Future ships will add POST endpoints for chat send + tool invocation
 * once the agent loop is refactored to expose a non-IPC entry point.
 */
export interface ApiServerDeps {
  chatPersistence: ChatPersistence | null;
  workspace: WorkspaceService;
  git: GitService;
  spend: SpendManager | null;
}

export class ApiServer {
  private server: Server | null = null;
  private port = 0;
  private startedAt: number | null = null;
  private readonly deps: ApiServerDeps;

  constructor(deps: ApiServerDeps) {
    this.deps = deps;
  }

  status(): ApiServerStatus {
    return {
      running: this.server !== null && this.server.listening,
      port: this.server?.listening ? this.port : null,
      startedAt: this.startedAt,
    };
  }

  async start(port: number): Promise<ApiServerStatus> {
    if (this.server) await this.stop();

    const server = http.createServer((req, res) => {
      void this.handle(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    this.server = server;
    this.port = port;
    this.startedAt = Date.now();
    logger.info(`[api-server] listening on 127.0.0.1:${port}`);
    return this.status();
  }

  async stop(): Promise<ApiServerStatus> {
    if (!this.server) return this.status();
    const server = this.server;
    this.server = null;
    this.startedAt = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    logger.info('[api-server] stopped');
    return this.status();
  }

  // ── Routing ─────────────────────────────────────────────────────────────

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);

    // Reject anything other than GET for the read-only v1.
    if (method !== 'GET' && method !== 'OPTIONS') {
      return this.respond(res, 405, { error: 'Method not allowed' });
    }
    if (method === 'OPTIONS') {
      res.writeHead(204, this.corsHeaders());
      res.end();
      return;
    }

    try {
      const path = url.pathname;
      if (path === '/v1/status') return this.routeStatus(res);
      if (path === '/v1/workspace') return this.routeWorkspace(res);
      if (path === '/v1/chats') return this.routeChats(res);
      if (path.startsWith('/v1/chats/')) {
        const id = path.slice('/v1/chats/'.length);
        return this.routeChatById(res, id);
      }
      if (path === '/v1/spend') return this.routeSpend(res);
      return this.respond(res, 404, { error: 'Not found', path });
    } catch (err) {
      logger.error('[api-server] handler threw:', err);
      return this.respond(res, 500, {
        error: 'Internal error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private routeStatus(res: http.ServerResponse): void {
    const version = app.getVersion();
    this.respond(res, 200, {
      ok: true,
      version,
      port: this.port,
      startedAt: this.startedAt,
    });
  }

  private async routeWorkspace(res: http.ServerResponse): Promise<void> {
    const root = this.deps.workspace.getRoot();
    if (!root) {
      this.respond(res, 200, { root: null });
      return;
    }
    let branch: string | null = null;
    let dirty: number | null = null;
    try {
      const status = await this.deps.git.for(root).status();
      branch = status.current ?? null;
      dirty =
        status.modified.length +
        status.created.length +
        status.deleted.length +
        status.renamed.length +
        status.staged.length +
        status.not_added.length;
    } catch {
      // Not a git repo or git unavailable — leave as null.
    }
    this.respond(res, 200, { root, branch, dirty });
  }

  private routeChats(res: http.ServerResponse): void {
    if (!this.deps.chatPersistence) {
      this.respond(res, 503, { error: 'chat persistence not initialised' });
      return;
    }
    // Scope to the active workspace when a chat is open, else list everything.
    const all = this.deps.chatPersistence.listAllChats();
    this.respond(res, 200, { chats: all });
  }

  private routeChatById(res: http.ServerResponse, id: string): void {
    if (!this.deps.chatPersistence) {
      this.respond(res, 503, { error: 'chat persistence not initialised' });
      return;
    }
    const decodedId = decodeURIComponent(id);
    const session = this.deps.chatPersistence.getChat(decodedId);
    if (!session) {
      this.respond(res, 404, { error: 'chat not found', id: decodedId });
      return;
    }
    const history = this.deps.chatPersistence.loadHistory(decodedId);
    this.respond(res, 200, { session, messageCount: history.length });
  }

  private async routeSpend(res: http.ServerResponse): Promise<void> {
    if (!this.deps.spend) {
      this.respond(res, 503, { error: 'spend manager not initialised' });
      return;
    }
    const status = await this.deps.spend.status();
    this.respond(res, 200, status);
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private corsHeaders(): Record<string, string> {
    // Localhost-only: allow any origin since the bind already restricts hosts.
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
  }

  private respond(res: http.ServerResponse, code: number, body: unknown): void {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      ...this.corsHeaders(),
    });
    res.end(JSON.stringify(body));
  }
}
