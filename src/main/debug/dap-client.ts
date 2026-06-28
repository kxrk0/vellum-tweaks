/**
 * dap-client.ts — Debug Adapter Protocol client over stdio.
 *
 * Wire format: Content-Length: N\r\n\r\n<JSON body>
 * Same framing as LSP (lsp-client.ts) — inline parser, no external deps.
 *
 * DAP differs from LSP:
 *  - Messages can be: request | response | event (not JSON-RPC).
 *  - Responses correlate to requests via `request_seq` (not `id`).
 *  - Events fire asynchronously without a corresponding request.
 *  - Sequence numbers start at 1 and increment per message.
 */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';

// ── DAP wire types ────────────────────────────────────────────────────────────

interface DapMessage {
  seq: number;
  type: 'request' | 'response' | 'event';
}

interface DapRequest extends DapMessage {
  type: 'request';
  command: string;
  arguments?: unknown;
}

interface DapResponse extends DapMessage {
  type: 'response';
  request_seq: number;
  success: boolean;
  command: string;
  message?: string;
  body?: unknown;
}

interface DapEvent extends DapMessage {
  type: 'event';
  event: string;
  body?: unknown;
}

type DapIncoming = DapResponse | DapEvent;

// ── Pending request registry ──────────────────────────────────────────────────

interface PendingRequest {
  resolve: (body: unknown) => void;
  reject: (err: Error) => void;
  command: string;
}

// ── DapClient ─────────────────────────────────────────────────────────────────

export class DapClient extends EventEmitter {
  private proc: ChildProcess | null = null;
  private seq = 0;
  private pending = new Map<number, PendingRequest>();
  private buf = Buffer.alloc(0);

  constructor(
    private readonly command: string,
    private readonly args: readonly string[],
    private readonly spawnEnv?: NodeJS.ProcessEnv
  ) {
    super();
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  start(): void {
    this.proc = spawn(this.command, this.args as string[], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: this.spawnEnv ?? process.env,
      windowsHide: true,
    });

    this.proc.stdout?.on('data', (chunk: Buffer) => this._onData(chunk));

    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.emit('adapter-stderr', chunk.toString('utf8'));
    });

    this.proc.on('exit', (code) => {
      this._rejectAll(`Debug adapter exited (code ${code ?? 'null'})`);
      this.proc = null;
      this.emit('exit', code);
    });

    this.proc.on('error', (err) => {
      this._rejectAll(`Debug adapter process error: ${err.message}`);
      this.proc = null;
      this.emit('adapter-error', err);
    });
  }

  stop(): void {
    this._rejectAll('DapClient stopped');
    if (this.proc) {
      this.proc.kill('SIGTERM');
      this.proc = null;
    }
    this.buf = Buffer.alloc(0);
  }

  isRunning(): boolean {
    return this.proc !== null;
  }

  // ── Framing parser ────────────────────────────────────────────────────────

  private _onData(chunk: Buffer): void {
    this.buf = Buffer.concat([this.buf, chunk]);

    while (true) {
      const sep = this.buf.indexOf('\r\n\r\n');
      if (sep === -1) break;

      const header = this.buf.slice(0, sep).toString('utf8');
      const lenMatch = /Content-Length:\s*(\d+)/i.exec(header);
      if (!lenMatch) {
        this.buf = this.buf.slice(sep + 4);
        continue;
      }

      const contentLength = parseInt(lenMatch[1] ?? '0', 10);
      const bodyStart = sep + 4;
      if (this.buf.length < bodyStart + contentLength) break;

      const body = this.buf.slice(bodyStart, bodyStart + contentLength).toString('utf8');
      this.buf = this.buf.slice(bodyStart + contentLength);

      try {
        const msg = JSON.parse(body) as DapIncoming;
        this._dispatch(msg);
      } catch {
        // Unparseable — skip.
      }
    }
  }

  private _dispatch(msg: DapIncoming): void {
    if (msg.type === 'response') {
      const res = msg as DapResponse;
      const entry = this.pending.get(res.request_seq);
      if (entry) {
        this.pending.delete(res.request_seq);
        if (res.success) {
          entry.resolve(res.body ?? null);
        } else {
          entry.reject(new Error(`DAP ${res.command} failed: ${res.message ?? 'unknown'}`));
        }
      }
    } else if (msg.type === 'event') {
      const ev = msg as DapEvent;
      this.emit('event', ev.event, ev.body);
    }
  }

  // ── Transport ─────────────────────────────────────────────────────────────

  request<T>(command: string, args?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.proc?.stdin) {
        reject(new Error('Debug adapter not running'));
        return;
      }
      const seq = ++this.seq;
      this.pending.set(seq, {
        resolve: resolve as (v: unknown) => void,
        reject,
        command,
      });
      const msg: DapRequest = { seq, type: 'request', command };
      if (args !== undefined) (msg as DapRequest & { arguments: unknown }).arguments = args;
      const bodyStr = JSON.stringify(msg);
      const frame = `Content-Length: ${Buffer.byteLength(bodyStr, 'utf8')}\r\n\r\n${bodyStr}`;
      this.proc.stdin.write(frame);
    });
  }

  private _rejectAll(reason: string): void {
    for (const [, entry] of this.pending) {
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }
}
