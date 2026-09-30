import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import nodePath from 'node:path';
import { URL } from 'node:url';
import { app } from 'electron';
import type { Server } from 'node:http';
import type { ChatPersistence } from '../persistence/chat-store';
import type { WorkspaceService } from '../workspace/service';
import type { GitService } from '../git/service';
import type { SpendManager } from '../spend/spend-manager';
import type { ApiServerStatus, HistoryTurn } from '@shared/types';
import { historyTurnsOf } from '../persistence/history-turns';
import { logger } from '../core/logger';
import { SSE_HEADERS, SSE_HEARTBEAT, SSE_HEARTBEAT_MS, sseChunk } from './sse';
import { TASK_BRANCH_HEADER, parseRemoteTaskRequest, taskRoute } from './fleet-routes';
import type { ServedFleet } from './fleet-routes';
import { sentinelRoute, type ServedSentinel } from './sentinel-routes';
import { SENTINEL_DISMISS_REASONS, SENTINEL_SOURCES } from '../sentinel/proposals';
import type { SentinelDismissReason, SentinelSource } from '@shared/types';

/**
 * Local HTTP API server — Phase B "vellum serve" foundation.
 *
 * v1 / v1.1 / v1.2 / v1.3 scope: read endpoints + chat dispatch +
 * recipe trigger + per-tool invocation. Localhost-only binding
 * (127.0.0.1); no auth (security boundary is the loopback interface).
 *
 * Routes:
 *   GET  /v1/status              → { ok, version, port, startedAt }
 *   GET  /v1/workspace           → { root, branch?, dirty?, origin? }
 *   GET  /v1/whoami              → { scope: 'full' | 'read' }            (v1.5)
 *   GET  /v1/chats               → ChatSession[]
 *   GET  /v1/chats/:id           → { session, messageCount }
 *   GET  /v1/spend               → SpendStatus
 *   GET  /v1/spend/series?days=N → SpendDayPoint[]                       (v1.2)
 *   GET  /v1/plugins             → InstalledPlugin[]                     (v1.2)
 *   GET  /v1/recipes             → Recipe[]                              (v1.2)
 *   GET  /v1/tools               → { tools: ToolDescriptor[] }           (v1.3)
 *   GET  /v1/events              → text/event-stream of AgentEvent       (v1.4)
 *   GET  /v1/tasks               → { root, tasks }                       (v1.5)
 *   GET  /v1/chats/:id/turns     → { session, turns } — HistoryTurn[]    (v1.5)
 *   GET  /v1/tasks/:id/diff      → { branch, shortstat, diff }           (v1.5)
 *   POST /v1/chat/send           → { queued: true } — body { message }
 *   POST /v1/chat/abort          → { aborted: boolean }                  (v1.4)
 *   POST /v1/recipes/:id/run     → { queued: true, steps: N }            (v1.2)
 *   POST /v1/tools/:name         → { content, isError? } — body { input } (v1.3)
 *   POST /v1/tasks               → { task } — body RemoteTaskRequest    (v1.5)
 *   POST /v1/tasks/:id/abort|pr|discard                                (v1.5)
 *   GET|POST /v1/sentinel…       → the runner's sentinel (sentinel-routes.ts) (v1.6)
 *
 * All getters are evaluated per-call so the server can start before the
 * chat handler / plugin host / etc. register their deps.
 *
 * v1.3 per-tool invocation policy: only an allowlisted set of read
 * tools is exposed. main/index.ts builds the `runTool` callable so the
 * api-server stays unaware of ToolContext internals; the route handler
 * checks the allowlist and forwards.
 */
export interface ApiServerDeps {
  chatPersistence: ChatPersistence | null;
  workspace: WorkspaceService;
  git: GitService;
  spend: SpendManager | null;
  chatDispatcher: () => ((text: string) => Promise<void>) | null;
  pluginHost?: () => { list: () => unknown[] } | null;
  recipeStore?: () => {
    list: () => Promise<unknown[]>;
    get: (id: string) => Promise<unknown | null>;
  } | null;
  /**
   * Subscribe to this runner's agent events, or null when the host has no
   * agent to watch. The return value unsubscribes.
   *
   * Optional for the same reason `toolRunner` is: the desktop's ApiServer
   * routes chat through `ipc/chat.ts`, whose events go to the renderer over
   * IPC and have no per-connection seam here, while the CLI's `vellum serve`
   * owns exactly one agent bridge and can hand its subscription straight
   * over. A host without one answers 503 and says which it is.
   */
  agentEvents?: () => ((onEvent: (e: unknown) => void) => () => void) | null;
  /** Stop the turn in flight; true when there was an agent to stop.
   *  Optional beside `agentEvents` and for the same reason — a host
   *  that cannot be given work cannot be asked to stop. */
  abortTurn?: () => (() => boolean) | null;
  /**
   * The runner's worktree fleet, or null. Optional beside `agentEvents` and
   * for the same reason: the desktop's own tasks reach its renderer over
   * IPC, while `vellum serve` is the machine a task is SENT to so it can
   * finish with the laptop shut.
   */
  fleet?: () => ServedFleet | null;
  /** The runner's sentinel, or null — optional beside `fleet`, whose tasks it starts. */
  sentinel?: () => ServedSentinel | null;
  toolRunner?: () => {
    /** Names of tools the runner will accept. Anything else 403s. */
    allowed: ReadonlySet<string>;
    /** Tool descriptors for the GET /v1/tools index. */
    describe(): Array<{ name: string; description: string; capability: string }>;
    /** Execute by name. Throws on unknown/disallowed names. */
    run(name: string, input: Record<string, unknown>):
      Promise<{ content: string; isError?: boolean }>;
  } | null;
}

export class ApiServer {
  private server: Server | null = null;
  private port = 0;
  private startedAt: number | null = null;
  private token = '';
  /** Read-only scope — GET routes only. Hand this one to dashboards and
   *  monitors; keep the full token for callers that may drive the agent. */
  private readToken = '';
  /** Whether the token files are actually on disk. The write is best-effort
   *  and only warns on failure, so reporting the path unconditionally would
   *  send a reader to a file that is not there. */
  private tokenWritten = false;
  private readonly deps: ApiServerDeps;

  constructor(deps: ApiServerDeps) {
    this.deps = deps;
  }

  /** Path of the 0600 file that holds the current session token so a local
   *  CLI client can authenticate. Removed on stop. */
  private tokenFilePath(): string {
    return nodePath.join(app.getPath('userData'), 'api-server-token');
  }

  status(): ApiServerStatus {
    const running = this.server !== null && this.server.listening;
    return {
      running,
      port: running ? this.port : null,
      startedAt: this.startedAt,
      token: running ? this.token : null,
      readToken: running ? this.readToken : null,
      tokenPath: running && this.tokenWritten ? this.tokenFilePath() : null,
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
    // Per-session bearer token. The loopback bind + Host/Origin checks stop
    // remote and browser-driven callers, but any local process can still reach
    // the socket; the token gates that. Persisted 0600 so a legit local CLI
    // client can read it, never logged.
    this.token = crypto.randomBytes(32).toString('hex');
    this.readToken = crypto.randomBytes(32).toString('hex');
    try {
      fs.writeFileSync(this.tokenFilePath(), this.token, { encoding: 'utf-8', mode: 0o600 });
      fs.writeFileSync(`${this.tokenFilePath()}-ro`, this.readToken, { encoding: 'utf-8', mode: 0o600 });
      this.tokenWritten = true;
    } catch (err) {
      this.tokenWritten = false;
      logger.warn('[api-server] could not persist token file:', err);
    }
    logger.info(`[api-server] listening on 127.0.0.1:${port}`);
    return this.status();
  }

  async stop(): Promise<ApiServerStatus> {
    if (!this.server) return this.status();
    const server = this.server;
    this.server = null;
    this.startedAt = null;
    this.token = '';
    this.readToken = '';
    try {
      fs.rmSync(this.tokenFilePath(), { force: true });
      fs.rmSync(`${this.tokenFilePath()}-ro`, { force: true });
    } catch { /* best-effort */ }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    logger.info('[api-server] stopped');
    return this.status();
  }

  // ── Routing ─────────────────────────────────────────────────────────────

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);

    // Defense in depth — we already bind to 127.0.0.1, but rejecting
    // anything except localhost-flavoured Host headers closes off DNS
    // rebinding attacks where a malicious page in the user's browser
    // resolves a hostile DNS name to 127.0.0.1 and then POSTs to it.
    if (!isLocalhostHost(req.headers.host)) {
      return this.respond(res, 421, {
        error: 'Host header not allowed — localhost only',
        host: req.headers.host ?? null,
      });
    }

    // Cross-origin CSRF guard. A browser ALWAYS attaches an Origin header to a
    // cross-origin request (and to same-origin POSTs); native callers (curl,
    // the CLI) attach none. The loopback bind + DNS-rebind Host check do NOT
    // stop a website the user is visiting from POSTing straight to
    // 127.0.0.1:<port> — and a `text/plain` body skips the CORS preflight, so
    // the request EXECUTES (driving the agent via /v1/chat/send) even though
    // the page can't read the response. Reject a present, non-localhost Origin
    // before any side effect; reflect a localhost Origin so a legit local
    // browser tool still works. ACAO is never `*`.
    const origin = req.headers.origin;
    if (origin !== undefined && !isLocalhostOrigin(origin)) {
      return this.respond(res, 403, { error: 'cross-origin request blocked', origin });
    }
    if (origin !== undefined) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');

    if (method === 'OPTIONS') {
      res.writeHead(204, this.corsHeaders());
      res.end();
      return;
    }
    if (method !== 'GET' && method !== 'POST') {
      return this.respond(res, 405, { error: 'Method not allowed' });
    }

    // Bearer-token auth with scopes. The health check (GET /v1/status) is
    // open; every other GET accepts either token; POST (side effects — drive
    // the agent, run recipes/tools) requires the FULL token, so a read-only
    // integration can never escalate to executing things.
    if (!(method === 'GET' && url.pathname === '/v1/status')) {
      const scope = this.authScope(req);
      if (!scope) {
        return this.respond(res, 401, { error: 'unauthorized — missing or invalid bearer token' });
      }
      if (method === 'POST' && scope !== 'full') {
        return this.respond(res, 403, { error: 'forbidden — this token is read-only' });
      }
    }

    try {
      const path = url.pathname;

      if (method === 'POST') {
        if (path === '/v1/chat/send') return this.routeChatSend(req, res);
        if (path === '/v1/chat/abort') return this.routeChatAbort(res);
        if (path === '/v1/tasks') return this.routeTaskDispatch(req, res);
        if (path === '/v1/tasks/tidy') return this.routeTasksTidy(res);
        const sentinelPost = sentinelRoute(path);
        if (sentinelPost) return this.routeSentinel(req, res, sentinelPost);
        const task = taskRoute(path);
        if (task?.action === 'tell') return this.routeTaskTell(req, res, task.id);
        if (task) return this.routeTaskAction(res, task.id, task.action);
        const runMatch = path.match(/^\/v1\/recipes\/([^/]+)\/run$/);
        if (runMatch) return this.routeRecipeRun(res, decodeURIComponent(runMatch[1]!));
        const toolMatch = path.match(/^\/v1\/tools\/([^/]+)$/);
        if (toolMatch) return this.routeToolInvoke(req, res, decodeURIComponent(toolMatch[1]!));
        return this.respond(res, 404, { error: 'Not found', path });
      }

      // method === 'GET' from here on.
      if (path === '/v1/status') return this.routeStatus(res);
      if (path === '/v1/workspace') return this.routeWorkspace(res);
      // Which token the caller holds, so a client can say "read-only" when it
      // is saved rather than on the first task it cannot start.
      if (path === '/v1/whoami') return this.respond(res, 200, { scope: this.authScope(req) });
      if (path === '/v1/chats') return this.routeChats(res);
      const turnsMatch = /^\/v1\/chats\/([^/]+)\/turns$/.exec(path);
      if (turnsMatch) return this.routeChatTurns(res, decodeURIComponent(turnsMatch[1]!));
      if (path.startsWith('/v1/chats/')) {
        const id = path.slice('/v1/chats/'.length);
        return this.routeChatById(res, id);
      }
      if (path === '/v1/spend') return this.routeSpend(res);
      if (path === '/v1/spend/series') return this.routeSpendSeries(res, url);
      if (path === '/v1/plugins') return this.routePlugins(res);
      if (path === '/v1/recipes') return this.routeRecipes(res);
      if (path === '/v1/tools') return this.routeToolsList(res);
      if (path === '/v1/events') return this.routeEvents(req, res);
      if (path === '/v1/tasks') return this.routeTasks(res);
      if (sentinelRoute(path)?.kind === 'view') return this.routeSentinel(req, res, { kind: 'view' }, true);
      const task = taskRoute(path);
      if (task?.action === 'diff' || task?.action === 'bundle') return this.routeTaskAction(res, task.id, task.action);
      return this.respond(res, 404, { error: 'Not found', path });
    } catch (err) {
      logger.error('[api-server] handler threw:', err);
      return this.respond(res, 500, {
        error: 'Internal error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * `POST /v1/chat/abort` — stop the turn in flight.
   *
   * A turn could be dispatched and watched and not stopped, so a remote
   * runner given the wrong work ran it to the agent's sixty-minute wall
   * clock on the user's own provider budget, and the only way out was to
   * kill `vellum serve`. POST, so it needs the FULL token: stopping is a
   * side effect and a read-only watcher must not be able to do it.
   *
   * `aborted: false` is an answer, not a failure — nothing was running.
   */
  private routeChatAbort(res: http.ServerResponse): void {
    const abort = this.deps.abortTurn?.();
    if (!abort) {
      this.respond(res, 503, { error: 'no agent on this host to stop' });
      return;
    }
    this.respond(res, 200, { aborted: abort() });
  }

  private async routeChatSend(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const dispatcher = this.deps.chatDispatcher();
    if (!dispatcher) {
      return this.respond(res, 503, { error: 'chat dispatcher not ready' });
    }

    let body: string;
    try {
      body = await readJsonBody(req, 64 * 1024);
    } catch (err) {
      return this.respond(res, 413, {
        error: 'Body too large or unreadable',
        message: err instanceof Error ? err.message : String(err),
      });
    }

    let payload: { message?: unknown };
    try {
      payload = JSON.parse(body) as { message?: unknown };
    } catch (err) {
      return this.respond(res, 400, {
        error: 'Invalid JSON',
        message: err instanceof Error ? err.message : String(err),
      });
    }

    const message = typeof payload.message === 'string' ? payload.message.trim() : '';
    if (!message) {
      return this.respond(res, 400, { error: 'message field required (non-empty string)' });
    }
    if (message.length > 32 * 1024) {
      return this.respond(res, 413, { error: 'message exceeds 32 KB cap' });
    }

    // Fire-and-forget. The dispatcher handles its own errors via the
    // chat broadcast channel — the HTTP caller doesn't wait for the
    // agent loop to complete.
    dispatcher(message).catch((err) => {
      logger.error('[api-server] dispatcher threw:', err);
    });

    return this.respond(res, 202, { queued: true });
  }

  /** Constant-time check of the `Authorization: Bearer <token>` header. */
  /** Which scope does the presented bearer grant? The full token opens
   *  everything; the read-only token only GET routes. Null = unauthorized. */
  private authScope(req: http.IncomingMessage): 'full' | 'read' | null {
    const header = req.headers['authorization'];
    if (typeof header !== 'string') return null;
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    const provided = Buffer.from(match[1]!);
    const eq = (expected: string): boolean => {
      if (!expected) return false;
      const buf = Buffer.from(expected);
      return provided.length === buf.length && crypto.timingSafeEqual(provided, buf);
    };
    if (eq(this.token)) return 'full';
    if (eq(this.readToken)) return 'read';
    return null;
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
    // The repository this runner serves, so a client can tell it from its own.
    let origin: string | null = null;
    try {
      origin = (await this.deps.git.for(root).raw(['remote', 'get-url', 'origin'])).trim() || null;
    } catch {
      // No origin remote, or not a repository.
    }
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
    this.respond(res, 200, { root, branch, dirty, origin });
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
    // Last assistant reply — lets a remote caller (the /remote-peek flow on
    // another machine) read a dispatched task's outcome without a new route.
    // Messages are canonical-shape {role, content: ContentBlock[]}; join the
    // text blocks of the newest assistant message that has any prose.
    let lastAssistant: string | null = null;
    for (let i = history.length - 1; i >= 0; i--) {
      const msg = history[i];
      if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.content)) continue;
      const text = msg.content
        .filter((b): b is { type: 'text'; text: string } =>
          (b as { type?: string }).type === 'text' && typeof (b as { text?: unknown }).text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (text) {
        lastAssistant = text.slice(0, 6 * 1024);
        break;
      }
    }
    this.respond(res, 200, { session, messageCount: history.length, lastAssistant });
  }

  /**
   * `GET /v1/chats/:id/turns` — a transcript as the desktop draws one, so a
   * runner's task can be read (and followed while it runs) from the machine
   * that sent it. The same builder the desktop's own chats go through.
   */
  private routeChatTurns(res: http.ServerResponse, id: string): void {
    if (!this.deps.chatPersistence) {
      this.respond(res, 503, { error: 'chat persistence not initialised' });
      return;
    }
    const session = this.deps.chatPersistence.getChat(id);
    if (!session) {
      this.respond(res, 404, { error: 'chat not found', id });
      return;
    }
    const turns = historyTurnsOf(this.deps.chatPersistence.loadHistory(id), this.deps.chatPersistence.loadUiMeta(id));
    this.respond(res, 200, { session, turns: clipTurnsForWire(turns) });
  }

  private async routeSpend(res: http.ServerResponse): Promise<void> {
    if (!this.deps.spend) {
      this.respond(res, 503, { error: 'spend manager not initialised' });
      return;
    }
    const status = await this.deps.spend.status();
    this.respond(res, 200, status);
  }

  private async routeSpendSeries(res: http.ServerResponse, url: URL): Promise<void> {
    if (!this.deps.spend) {
      this.respond(res, 503, { error: 'spend manager not initialised' });
      return;
    }
    const daysRaw = url.searchParams.get('days');
    const days = daysRaw ? Number.parseInt(daysRaw, 10) : 14;
    if (!Number.isFinite(days) || days <= 0) {
      this.respond(res, 400, { error: '`days` must be a positive integer' });
      return;
    }
    const series = await this.deps.spend.dailySeries(days);
    this.respond(res, 200, { series });
  }

  private routePlugins(res: http.ServerResponse): void {
    const host = this.deps.pluginHost?.();
    if (!host) {
      this.respond(res, 503, { error: 'plugin host not initialised' });
      return;
    }
    this.respond(res, 200, { plugins: host.list() });
  }

  private async routeRecipes(res: http.ServerResponse): Promise<void> {
    const store = this.deps.recipeStore?.();
    if (!store) {
      this.respond(res, 503, { error: 'recipe store not initialised' });
      return;
    }
    const recipes = await store.list();
    this.respond(res, 200, { recipes });
  }

  /**
   * `GET /v1/events` — the turn as it happens.
   *
   * A remote runner could be given work and not watched: the POST returns
   * 202 and `/remote-peek` polls for the newest assistant message, so a
   * caller learned that a turn had ENDED and nothing about it while it ran.
   *
   * Held open until the client goes away. The subscription is dropped on
   * `close`, which fires for a client that disconnects AND for one the
   * server closes, so there is one teardown rather than a pair that can
   * disagree. The heartbeat is a comment frame: an idle stream has to say
   * something or a proxy will decide it is dead.
   */
  private routeEvents(req: http.IncomingMessage, res: http.ServerResponse): void {
    const subscribe = this.deps.agentEvents?.();
    if (!subscribe) {
      this.respond(res, 503, {
        error: 'no agent on this host to watch',
        detail: 'POST /v1/chat/send answers 503 here too; read routes are unaffected.',
      });
      return;
    }

    res.writeHead(200, { ...SSE_HEADERS, ...this.corsHeaders() });
    // Some clients hold the first frame until something arrives; an opening
    // comment makes the connection observably live.
    res.write(SSE_HEARTBEAT);

    const unsubscribe = subscribe((event) => {
      // A write to a half-closed socket throws; the close handler below is
      // what tidies up, so this only has to not take the process with it.
      try {
        res.write(sseChunk(event as { type?: string } & Record<string, unknown>));
      } catch {
        /* the close handler owns teardown */
      }
    });

    const beat = setInterval(() => {
      try {
        res.write(SSE_HEARTBEAT);
      } catch {
        /* same */
      }
    }, SSE_HEARTBEAT_MS);
    beat.unref?.();

    // ONE teardown. `close` fires for a client that hung up and for a
    // response the server ended, so the `aborted` listener beside it was a
    // second path to the same call — and both fired, unsubscribing twice.
    res.on('close', () => {
      clearInterval(beat);
      try {
        unsubscribe();
      } catch {
        /* a listener that throws on removal must not leak the interval */
      }
    });
  }

  private routeTasks(res: http.ServerResponse): void {
    const fleet = this.deps.fleet?.();
    if (!fleet) return this.respond(res, 503, { error: 'no fleet on this host' });
    this.respond(res, 200, { root: fleet.root(), tasks: fleet.list() });
  }

  /**
   * `POST /v1/tasks` — start a worktree task on this machine.
   *
   * Answers once the task is RUNNING, not when it ends: the worktree and the
   * project's env.yaml setup happen first, so the caller learns here whether
   * the task could start at all — a bad `done:` line, a model this provider
   * does not list — rather than from a row that failed while nobody watched.
   */
  private async routeTaskDispatch(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const fleet = this.deps.fleet?.();
    if (!fleet) return this.respond(res, 503, { error: 'no fleet on this host' });
    let body: string;
    try {
      body = await readJsonBody(req, 64 * 1024);
    } catch (err) {
      return this.respond(res, 413, {
        error: 'Body too large or unreadable',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch (err) {
      return this.respond(res, 400, {
        error: 'Invalid JSON',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    const parsed = parseRemoteTaskRequest(raw);
    if (!parsed.ok) return this.respond(res, 400, { error: parsed.error });
    try {
      this.respond(res, 202, { task: await fleet.dispatch(parsed.request) });
    } catch (err) {
      this.respond(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** `POST /v1/tasks/tidy` — drop the worktrees and branches nothing needs any more. */
  private async routeTasksTidy(res: http.ServerResponse): Promise<void> {
    const fleet = this.deps.fleet?.();
    if (!fleet) return this.respond(res, 503, { error: 'no fleet on this host' });
    try {
      this.respond(res, 200, await fleet.tidy());
    } catch (err) {
      this.respond(res, 409, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * The runner's sentinel (sentinel-routes.ts). A read is GET /v1/sentinel;
   * every POST answers with the fresh view, or the reason it could not.
   */
  private async routeSentinel(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    route: NonNullable<ReturnType<typeof sentinelRoute>>,
    read = false
  ): Promise<void> {
    const sentinel = this.deps.sentinel?.();
    if (!sentinel) return this.respond(res, 503, { error: 'no sentinel on this host' });
    if (read) return this.respond(res, 200, sentinel.view());
    let body: Record<string, unknown> = {};
    if (route.kind !== 'patrol') {
      try {
        const raw: unknown = JSON.parse((await readJsonBody(req, 64 * 1024)) || '{}');
        body = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      } catch (err) {
        return this.respond(res, 400, { error: 'body must be a JSON object', message: err instanceof Error ? err.message : String(err) });
      }
    }
    try {
      switch (route.kind) {
        case 'view': {
          const saved = sentinel.save(body);
          return saved.ok ? this.respond(res, 200, saved.view) : this.respond(res, 400, { error: saved.reason });
        }
        case 'patrol':
          return this.respond(res, 200, await sentinel.patrol());
        case 'unmute':
          if (!SENTINEL_SOURCES.includes(body.source as SentinelSource)) {
            return this.respond(res, 400, { error: `source must be one of ${SENTINEL_SOURCES.join(', ')}` });
          }
          return this.respond(res, 200, sentinel.unmute(body.source as SentinelSource));
        case 'dismiss':
          if (!SENTINEL_DISMISS_REASONS.includes(body.reason as SentinelDismissReason)) {
            return this.respond(res, 400, { error: `reason must be one of ${SENTINEL_DISMISS_REASONS.join(', ')}` });
          }
          return this.respond(res, 200, sentinel.dismiss(route.id, body.reason as SentinelDismissReason));
        case 'start':
          return this.respond(res, 200, await sentinel.start(route.id, Object.keys(body).length ? body : undefined));
      }
    } catch (err) {
      this.respond(res, 409, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** `POST /v1/tasks/:id/tell` `{ text }` — a note to a running task. */
  private async routeTaskTell(req: http.IncomingMessage, res: http.ServerResponse, id: string): Promise<void> {
    const fleet = this.deps.fleet?.();
    if (!fleet) return this.respond(res, 503, { error: 'no fleet on this host' });
    if (!fleet.list().some((t) => t.id === id)) return this.respond(res, 404, { error: 'no such task on this runner', id });
    let text: unknown;
    try {
      text = (JSON.parse(await readJsonBody(req, 64 * 1024)) as { text?: unknown }).text;
    } catch (err) {
      return this.respond(res, 400, { error: 'body must be JSON with a text field', message: err instanceof Error ? err.message : String(err) });
    }
    if (typeof text !== 'string') return this.respond(res, 400, { error: 'text field required (string)' });
    try {
      fleet.tell(id, text);
      this.respond(res, 200, { told: true });
    } catch (err) {
      this.respond(res, 409, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The per-task routes. 404 for a task this runner never had; 409 with the
   *  fleet's own reason for one that cannot do it now (still running, no
   *  branch, gh missing). */
  private async routeTaskAction(res: http.ServerResponse, id: string, action: string): Promise<void> {
    const fleet = this.deps.fleet?.();
    if (!fleet) return this.respond(res, 503, { error: 'no fleet on this host' });
    if (!fleet.list().some((t) => t.id === id)) {
      return this.respond(res, 404, { error: 'no such task on this runner', id });
    }
    try {
      switch (action) {
        case 'diff':
          return this.respond(res, 200, await fleet.diff(id));
        case 'bundle': {
          const { branch, bundle } = await fleet.bundle(id);
          res.writeHead(200, {
            'Content-Type': 'application/x-git-bundle',
            'Content-Length': bundle.length,
            [TASK_BRANCH_HEADER]: branch,
            ...this.corsHeaders(),
          });
          res.end(bundle);
          return;
        }
        case 'abort':
          return this.respond(res, 200, { aborted: fleet.abort(id) });
        case 'pr':
          return this.respond(res, 200, { url: await fleet.openPR(id) });
        case 'discard':
          await fleet.discard(id);
          return this.respond(res, 200, { discarded: true });
        case 'retry':
          return this.respond(res, 202, { task: await fleet.retry(id) });
        default:
          return this.respond(res, 404, { error: 'Not found', action });
      }
    } catch (err) {
      this.respond(res, 409, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  private routeToolsList(res: http.ServerResponse): void {
    const runner = this.deps.toolRunner?.();
    if (!runner) {
      this.respond(res, 503, { error: 'tool runner not initialised' });
      return;
    }
    this.respond(res, 200, { tools: runner.describe() });
  }

  private async routeToolInvoke(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    name: string
  ): Promise<void> {
    const runner = this.deps.toolRunner?.();
    if (!runner) {
      this.respond(res, 503, { error: 'tool runner not initialised' });
      return;
    }
    if (!runner.allowed.has(name)) {
      this.respond(res, 403, {
        error: 'tool not exposed over HTTP',
        name,
        allowed: [...runner.allowed].sort(),
      });
      return;
    }

    let body: string;
    try {
      body = await readJsonBody(req, 64 * 1024);
    } catch (err) {
      this.respond(res, 413, {
        error: 'Body too large or unreadable',
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    let payload: { input?: unknown } = {};
    if (body.trim()) {
      try {
        payload = JSON.parse(body) as { input?: unknown };
      } catch (err) {
        this.respond(res, 400, {
          error: 'Invalid JSON',
          message: err instanceof Error ? err.message : String(err),
        });
        return;
      }
    }
    const input = typeof payload.input === 'object' && payload.input !== null
      ? (payload.input as Record<string, unknown>)
      : {};

    try {
      const result = await runner.run(name, input);
      this.respond(res, 200, result);
    } catch (err) {
      this.respond(res, 500, {
        error: 'tool execution failed',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async routeRecipeRun(res: http.ServerResponse, id: string): Promise<void> {
    const store = this.deps.recipeStore?.();
    if (!store) {
      this.respond(res, 503, { error: 'recipe store not initialised' });
      return;
    }
    const dispatcher = this.deps.chatDispatcher();
    if (!dispatcher) {
      this.respond(res, 503, { error: 'chat dispatcher not ready' });
      return;
    }
    const recipe = (await store.get(id)) as
      | { name: string; steps: Array<{ instruction: string }> }
      | null;
    if (!recipe) {
      this.respond(res, 404, { error: 'recipe not found', id });
      return;
    }
    if (recipe.steps.length === 0) {
      this.respond(res, 400, { error: 'recipe has no steps', id });
      return;
    }
    // Dispatch the first step into the chat agent. Multi-step replay
    // happens via the agent's apply_recipe tool — see /run-recipe in
    // the renderer for the human-in-the-loop variant.
    dispatcher(recipe.steps[0]!.instruction).catch((err) => {
      logger.error('[api-server] recipe dispatcher threw:', err);
    });
    this.respond(res, 202, { queued: true, recipeId: id, steps: recipe.steps.length });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private corsHeaders(): Record<string, string> {
    // ACAO + Vary are set per-request in handle() — reflected only for a
    // localhost Origin, never `*`, so a website the user visits can neither
    // read API responses nor pass a JSON-POST preflight to the local agent.
    return {
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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

/** A tool result over the wire is a preview, as the transcript's rows show
 *  one: a runner's `npm test` log can be megabytes, polled every few seconds. */
export const MAX_WIRE_TOOL_RESULT_CHARS = 8 * 1024;

export function clipTurnsForWire(turns: HistoryTurn[]): HistoryTurn[] {
  return turns.map((t) =>
    t.toolCalls
      ? {
          ...t,
          toolCalls: t.toolCalls.map((c) =>
            c.result && c.result.length > MAX_WIRE_TOOL_RESULT_CHARS
              ? { ...c, result: `${c.result.slice(0, MAX_WIRE_TOOL_RESULT_CHARS)}\n… ${c.result.length - MAX_WIRE_TOOL_RESULT_CHARS} more characters on the runner` }
              : c
          ),
        }
      : t
  );
}

/** Strip the optional `:port` from a Host header, handling bracketed IPv6.
 *  `split(':')[0]` is wrong for IPv6 — "[::1]" → "[" and "::1" → "" — so the
 *  IPv6 loopback branches below were dead. A bracketed literal must be exactly
 *  "[ipv6]" or "[ipv6]:port"; anything else after the "]" (e.g. the forged
 *  authority "[::1].evil.com") is returned whole so it fails the allowlist. */
export function hostWithoutPort(host: string): string {
  const h = host.trim();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end !== -1) {
      const after = h.slice(end + 1);
      if (after === '' || /^:\d+$/.test(after)) return h.slice(1, end);
    }
    return h; // malformed bracketed authority → won't match the allowlist
  }
  // IPv4 / hostname: strip a single trailing ":port". A bare unbracketed IPv6
  // literal has multiple colons and no port to strip — keep it whole.
  if (h.includes(':') && h.indexOf(':') === h.lastIndexOf(':')) {
    return h.slice(0, h.indexOf(':'));
  }
  return h;
}

/** Accept only Host headers that point at the local loopback. Catches
 *  the common DNS-rebinding shape ("Host: evil.com" resolving to
 *  127.0.0.1) while staying tolerant of explicit port suffixes. */
export function isLocalhostHost(host: string | undefined): boolean {
  if (!host) return false;
  const justHost = hostWithoutPort(host).toLowerCase();
  return (
    justHost === '127.0.0.1' ||
    justHost === '::1' ||
    justHost === 'localhost'
  );
}

/** True only for an Origin header pointing at the local loopback. Used as the
 *  cross-origin CSRF gate: a present, non-localhost Origin is a website the
 *  user is visiting and must be rejected. Parses via URL so a hostile value
 *  like "https://127.0.0.1.evil.com" (hostname = the evil host) can't pass. */
export function isLocalhostOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  let hostname: string;
  try {
    hostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

/** Read a request body into a string, capping at `maxBytes` to bound
 *  memory use on hostile or runaway callers. Rejects when the cap is
 *  exceeded; resolves with the buffered string when the stream ends. */
function readJsonBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`body exceeds ${maxBytes} byte cap`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}
