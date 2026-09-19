/**
 * lsp-client.ts — standard LSP client (NOT tsserver-specific).
 *
 * Speaks the Language Server Protocol over stdio:
 *   Content-Length: <N>\r\n\r\n<JSON-RPC body>
 *
 * No external LSP library is used; the framing parser is inline (~100 lines).
 * Auto-restarts on crash with exponential backoff capped at 30 s.
 */

import { spawn } from 'node:child_process';
import { guardChild } from '../core/watch-guard';
import type { ChildProcess } from 'node:child_process';
import * as path from 'node:path';

// ── JSON-RPC / LSP wire types ─────────────────────────────────────────────────

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params: unknown;
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

// ── LSP protocol types ────────────────────────────────────────────────────────

export interface LspPosition {
  /** 0-based line. */
  line: number;
  /** 0-based UTF-16 character offset. */
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspLocation {
  uri: string;
  range: LspRange;
}

export interface LspLocationLink {
  originSelectionRange?: LspRange;
  targetUri: string;
  targetRange: LspRange;
  targetSelectionRange: LspRange;
}

export interface LspHoverResult {
  contents: { kind: 'markdown' | 'plaintext'; value: string } | string;
  range?: LspRange;
}

export interface LspCompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string | { kind: string; value: string };
  insertText?: string;
}

export interface LspCompletionList {
  isIncomplete: boolean;
  items: LspCompletionItem[];
}

export interface LspDocumentSymbol {
  name: string;
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
}

export interface LspTextDocumentItem {
  uri: string;
  languageId: string;
  version: number;
  text: string;
}

/** LSP severity. 1 = Error, 2 = Warning, 3 = Information, 4 = Hint. */
export type LspSeverity = 1 | 2 | 3 | 4;

export interface LspDiagnostic {
  range: LspRange;
  severity?: LspSeverity;
  code?: string | number;
  source?: string;
  message: string;
}

export interface LspPublishDiagnostics {
  uri: string;
  /** Present when the server echoes the document version it analysed. */
  version?: number;
  diagnostics: LspDiagnostic[];
}

// ── Internal pending-request registry ────────────────────────────────────────

type PendingEntry = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  method: string;
};

/**
 * Send the LSP shutdown/exit handshake but ALWAYS force-kill afterwards, even
 * when the server is alive-but-unresponsive. `stop()` is awaited by
 * `ServerRegistry.stopAll()` on workspace-switch / app-quit, so a server that
 * never answers `shutdown` would otherwise hang the whole teardown forever.
 * Races the handshake against `timeoutMs`, then kills regardless. Exported
 * (thunk-based, no `this`) so it's unit-testable without spawning a server.
 */
export async function shutdownSequence(
  ops: { request: () => Promise<unknown>; notify: () => void; kill: () => void },
  timeoutMs = 2000
): Promise<void> {
  // `.catch` so a late rejection (the process exit rejecting the still-pending
  // shutdown request after the timeout won) never surfaces as unhandledRejection.
  const handshake = (async () => {
    await ops.request();
    ops.notify();
  })().catch(() => {});

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });

  await Promise.race([handshake, timeout]);
  if (timer) clearTimeout(timer);
  ops.kill();
}

// ── LspClient ─────────────────────────────────────────────────────────────────

/** Deadline for an ordinary request. Long enough for a busy server to
 *  answer, short enough that a wedged one does not hold a tool call. */
const REQUEST_TIMEOUT_MS = 10_000;

/** `initialize` indexes the workspace on some servers, so it gets its own. */
const INIT_TIMEOUT_MS = 60_000;

export class LspClient {
  private proc: ChildProcess | null = null;
  private id = 0;
  private pending = new Map<number, PendingEntry>();

  /** Raw bytes buffer for the stdout framing parser. */
  private buf = Buffer.alloc(0);

  /** Monotonically-increasing doc version per URI. */
  private docVersions = new Map<string, number>();

  /** Whether the server has completed initialization. */
  private initialized = false;
  /** Queued notifications to flush after initialization. */
  private initQueue: (() => void)[] = [];

  /**
   * Last diagnostics published per URI, and who is waiting for the next set.
   *
   * Diagnostics are the one thing in LSP that the server PUSHES: there is no
   * request to ask "what is wrong with this file", only `publishDiagnostics`
   * arriving when the server has finished analysing. So a caller that wants
   * them has to change the document and then wait for the next publish, which
   * is what `waitForDiagnostics` does. These notifications used to be dropped
   * on the floor, which is why edit-time feedback existed for TypeScript only.
   */
  private diagnostics = new Map<string, LspDiagnostic[]>();
  private diagnosticWaiters = new Map<string, Array<(d: LspDiagnostic[]) => void>>();

  // Auto-restart state.
  private restartDelay = 1000; // ms, doubles on each crash up to 30 s
  private readonly maxRestartDelay = 30_000;
  private stopRequested = false;

  constructor(
    private readonly command: string,
    private readonly args: readonly string[],
    private readonly workspaceRoot: string
  ) {}

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    this.stopRequested = false;
    await this._spawn();
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this._rejectAll('LspClient stopped');
    if (this.proc) {
      const proc = this.proc;
      // proc stays set during the handshake so _request/_notify can still write
      // to stdin; shutdownSequence force-kills if the server doesn't answer.
      await shutdownSequence({
        request: () => this._request('shutdown', null),
        notify: () => this._notify('exit', null),
        kill: () => proc.kill()
      });
      this.proc = null;
    }
    this.initialized = false;
    this.initQueue = [];
  }

  isRunning(): boolean {
    return this.proc !== null && this.initialized;
  }

  // ── Low-level transport ───────────────────────────────────────────────────

  private async _spawn(): Promise<void> {
    this.initialized = false;

    this.proc = guardChild(
      spawn(this.command, this.args as string[], {
      cwd: this.workspaceRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env
    }),
      'language server'
    );

    this.proc.stdout?.on('data', (chunk: Buffer) => this._onData(chunk));
    this.proc.stderr?.on('data', () => {
      // Language servers write verbose progress to stderr — swallow it.
    });

    this.proc.on('exit', () => {
      this._rejectAll('LSP server process exited unexpectedly');
      this.pending.clear();
      this.proc = null;
      this.initialized = false;
      this.initQueue = [];
      if (!this.stopRequested) this._scheduleRestart();
    });

    await this._handshake();
  }

  private _scheduleRestart(): void {
    const delay = this.restartDelay;
    this.restartDelay = Math.min(this.restartDelay * 2, this.maxRestartDelay);
    setTimeout(() => {
      if (!this.stopRequested) {
        this._spawn().catch(() => undefined);
      }
    }, delay);
  }

  /** LSP initialize / initialized handshake. */
  private async _handshake(): Promise<void> {
    const rootUri = `file://${this.workspaceRoot.replace(/\\/g, '/')}`;

    // A cold rust-analyzer or gopls can spend a minute here; the ordinary
    // query deadline would abandon a server that was merely starting.
    await this._request('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(this.workspaceRoot) }],
      capabilities: {
        textDocument: {
          synchronization: { openClose: true, change: 2 /* Incremental */ },
          definition: { linkSupport: false },
          references: {},
          hover: { contentFormat: ['markdown', 'plaintext'] },
          completion: { completionItem: { documentationFormat: ['markdown', 'plaintext'] } },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true }
        },
        workspace: { workspaceFolders: true }
      },
      clientInfo: { name: 'vellum-code', version: '1.0.0' }
    }, INIT_TIMEOUT_MS);

    this._notify('initialized', {});
    this.initialized = true;
    this.restartDelay = 1000; // reset backoff on successful handshake

    // Flush any notifications that arrived while we were handshaking.
    for (const fn of this.initQueue) fn();
    this.initQueue = [];
  }

  // ── Framing parser (Content-Length: N\r\n\r\n<body>) ─────────────────────

  private _onData(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk]);

    while (true) {
      // Find the header separator.
      const sep = this.buf.indexOf('\r\n\r\n');
      if (sep === -1) break;

      const header = this.buf.slice(0, sep).toString('utf8');
      const lenMatch = /Content-Length:\s*(\d+)/i.exec(header);
      if (!lenMatch) {
        // Malformed — discard header.
        this.buf = this.buf.slice(sep + 4);
        continue;
      }

      const contentLength = parseInt(lenMatch[1] ?? '0', 10);
      const bodyStart = sep + 4;
      if (this.buf.length < bodyStart + contentLength) break; // wait for more data

      const body = this.buf.slice(bodyStart, bodyStart + contentLength).toString('utf8');
      this.buf = this.buf.slice(bodyStart + contentLength);

      try {
        const msg = JSON.parse(body) as JsonRpcResponse | JsonRpcNotification;
        if ('id' in msg && msg.id !== undefined) {
          const res = msg as JsonRpcResponse;
          const entry = this.pending.get(res.id);
          if (entry) {
            this.pending.delete(res.id);
            if (res.error) {
              entry.reject(new Error(`LSP ${entry.method}: ${res.error.message}`));
            } else {
              entry.resolve(res.result ?? null);
            }
          }
        }
        else {
          const note = msg as JsonRpcNotification;
          if (note.method === 'textDocument/publishDiagnostics') {
            this._onPublishDiagnostics(note.params as LspPublishDiagnostics);
          }
          // Every other notification (progress, log messages) is ignored.
        }
      } catch {
        // Unparseable body — skip.
      }
    }
  }

  /**
   * A request that never comes back used to wait forever: the promise was
   * settled only by the server's reply or by the process exiting. A wedged
   * language server therefore hung its CALLER — and one of those callers is
   * `read_file`, by way of `LspHost.outline`, so a stuck server could take a
   * tool call with it. Every outbound call gets a deadline.
   */
  private _request<T>(
    method: string,
    params: unknown,
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.proc?.stdin?.writable) {
        reject(new Error('LSP server not running'));
        return;
      }
      const id = ++this.id;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LSP request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      const settle = <R>(fn: (v: R) => void) => (v: R): void => {
        clearTimeout(timer);
        fn(v);
      };
      this.pending.set(id, {
        resolve: settle(resolve) as (v: unknown) => void,
        reject: settle(reject),
        method,
      });
      const msg: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };
      const body = JSON.stringify(msg);
      const frame = `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`;
      this.proc.stdin.write(frame);
    });
  }

  private _notify(method: string, params: unknown): void {
    if (!this.proc?.stdin?.writable) return;
    const msg: JsonRpcNotification = { jsonrpc: '2.0', method, params };
    const body = JSON.stringify(msg);
    const frame = `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`;
    this.proc.stdin.write(frame);
  }

  private _rejectAll(reason: string): void {
    for (const [, entry] of this.pending) {
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }

  // ── After-init guard ──────────────────────────────────────────────────────

  private _afterInit<T>(fn: () => Promise<T>): Promise<T> {
    if (this.initialized) return fn();
    return new Promise<T>((resolve, reject) => {
      this.initQueue.push(() => fn().then(resolve, reject));
    });
  }

  // ── High-level API ────────────────────────────────────────────────────────

  openDocument(uri: string, languageId: string, text: string): void {
    const version = 1;
    this.docVersions.set(uri, version);
    const item: LspTextDocumentItem = { uri, languageId, version, text };
    if (this.initialized) {
      this._notify('textDocument/didOpen', { textDocument: item });
    } else {
      this.initQueue.push(() => this._notify('textDocument/didOpen', { textDocument: item }));
    }
  }

  changeDocument(uri: string, text: string): void {
    const version = (this.docVersions.get(uri) ?? 0) + 1;
    this.docVersions.set(uri, version);
    this._notify('textDocument/didChange', {
      textDocument: { uri, version },
      contentChanges: [{ text }]
    });
  }

  saveDocument(uri: string): void {
    this._notify('textDocument/didSave', { textDocument: { uri } });
  }

  closeDocument(uri: string): void {
    this.docVersions.delete(uri);
    this.diagnostics.delete(uri);
    this._notify('textDocument/didClose', { textDocument: { uri } });
  }

  // ── Diagnostics ───────────────────────────────────────────────────────────

  private _onPublishDiagnostics(params: LspPublishDiagnostics): void {
    if (!params?.uri) return;
    const list = Array.isArray(params.diagnostics) ? params.diagnostics : [];
    this.diagnostics.set(params.uri, list);
    const waiters = this.diagnosticWaiters.get(params.uri);
    if (waiters?.length) {
      this.diagnosticWaiters.delete(params.uri);
      for (const w of waiters) w(list);
    }
  }

  /** The most recent diagnostics for a URI, or null if none have arrived. */
  latestDiagnostics(uri: string): LspDiagnostic[] | null {
    return this.diagnostics.get(uri) ?? null;
  }

  /** True when this client already has the document open — so a caller that
   *  opens one temporarily knows whether closing it would evict someone. */
  isDocumentOpen(uri: string): boolean {
    return this.docVersions.has(uri);
  }

  /**
   * Resolve on the NEXT publish for `uri`, or on timeout.
   *
   * The timeout is not an error path, it is the normal one for a server that
   * has nothing new to say: several publish only when the diagnostic set
   * CHANGES, so an edit that introduces nothing produces no message at all.
   * Falling back to the last known set treats that silence as "unchanged",
   * which is what it means.
   */
  waitForDiagnostics(uri: string, timeoutMs: number): Promise<LspDiagnostic[] | null> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (d: LspDiagnostic[] | null): void => {
        if (settled) return;
        settled = true;
        resolve(d);
      };
      const list = this.diagnosticWaiters.get(uri) ?? [];
      list.push((d) => done(d));
      this.diagnosticWaiters.set(uri, list);
      const timer = setTimeout(() => {
        const waiters = this.diagnosticWaiters.get(uri);
        if (waiters) {
          const next = waiters.filter((w) => w !== list[list.length - 1]);
          if (next.length) this.diagnosticWaiters.set(uri, next);
          else this.diagnosticWaiters.delete(uri);
        }
        done(this.diagnostics.get(uri) ?? null);
      }, timeoutMs);
      timer.unref?.();
    });
  }

  definition(uri: string, line: number, character: number): Promise<(LspLocation | LspLocationLink)[]> {
    return this._afterInit(() =>
      this._request<(LspLocation | LspLocationLink)[] | LspLocation | null>(
        'textDocument/definition',
        { textDocument: { uri }, position: { line, character } }
      ).then((r) => {
        if (!r) return [];
        return Array.isArray(r) ? r : [r];
      })
    );
  }

  references(uri: string, line: number, character: number): Promise<LspLocation[]> {
    return this._afterInit(() =>
      this._request<LspLocation[] | null>(
        'textDocument/references',
        {
          textDocument: { uri },
          position: { line, character },
          context: { includeDeclaration: true }
        }
      ).then((r) => r ?? [])
    );
  }

  hover(uri: string, line: number, character: number): Promise<LspHoverResult | null> {
    return this._afterInit(() =>
      this._request<LspHoverResult | null>(
        'textDocument/hover',
        { textDocument: { uri }, position: { line, character } }
      ).then((r) => r ?? null)
    );
  }

  completion(uri: string, line: number, character: number): Promise<LspCompletionItem[]> {
    return this._afterInit(() =>
      this._request<LspCompletionList | LspCompletionItem[] | null>(
        'textDocument/completion',
        {
          textDocument: { uri },
          position: { line, character },
          context: { triggerKind: 1 /* Invoked */ }
        }
      ).then((r) => {
        if (!r) return [];
        if (Array.isArray(r)) return r;
        return r.items;
      })
    );
  }

  documentSymbol(uri: string): Promise<LspDocumentSymbol[]> {
    return this._afterInit(() =>
      this._request<LspDocumentSymbol[] | null>(
        'textDocument/documentSymbol',
        { textDocument: { uri } }
      ).then((r) => r ?? [])
    );
  }
}
