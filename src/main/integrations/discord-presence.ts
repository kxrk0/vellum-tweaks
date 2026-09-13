/**
 * Native Discord Rich Presence for Vellum. Speaks Discord's local IPC protocol
 * directly over the platform pipe (no third-party extension, no heavy deps), so
 * the presence shows "Vellum Code" with our own application branding.
 *
 * It reports the AGENT's state — coding, which project, which mode — with
 * elapsed time and a button to the product site. The model it grew from
 * (iCrawl/discord-vscode, MIT) described an editor: a per-language icon
 * fetched from a GitHub asset host, a file name, a cursor line, a problem
 * count. None of that describes this app any more, so all of it is gone along
 * with the external image dependency it carried.
 */
import net from 'node:net';
import { APP_TITLE, SITE_URL } from '@shared/brand';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { logger } from '../core/logger';

/** Vellum's own Discord application id — shows "Vellum Code" branding. Public. */
export const VELLUM_DISCORD_CLIENT_ID = '1520855089118449865';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

/** Min gap between SET_ACTIVITY frames — Discord rate-limits ~5 per 20 s. */
const ACTIVITY_THROTTLE_MS = 2_000;
/** Report "Away" after this much with nothing happening. */
const IDLE_AFTER_MS = 10 * 60_000;

export interface PresenceContext {
  /** A turn is running right now. */
  working: boolean;
  /** The mode that turn is running under (`agent`, `plan`, `design`, …). */
  mode: string | null;
  workspaceName: string | null;
}

/** What Discord shows on the first line, for each state the app can be in. */
export function detailsFor(c: PresenceContext, idle: boolean): string {
  if (c.working) return 'Coding';
  if (idle) return 'Away';
  return c.workspaceName ? `In ${c.workspaceName}` : 'No project open';
}

/** The second line: the project, and the mode when it is not the plain one. */
export function stateFor(c: PresenceContext): string | null {
  const parts: string[] = [];
  if (c.working && c.workspaceName) parts.push(c.workspaceName);
  if (c.working && c.mode && c.mode !== 'agent') parts.push(`${c.mode} mode`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function pipePath(index: number): string {
  if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${index}`;
  const base =
    process.env['XDG_RUNTIME_DIR'] ||
    process.env['TMPDIR'] ||
    process.env['TMP'] ||
    process.env['TEMP'] ||
    os.tmpdir();
  return path.join(base, `discord-ipc-${index}`);
}

export class DiscordPresence {
  private socket: net.Socket | null = null;
  private clientId = '';
  private enabled = false;
  private connected = false;
  private startTimestamp = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private throttleTimer: NodeJS.Timeout | null = null;
  private lastSendAt = 0;
  private idle = false;
  private readBuffer = Buffer.alloc(0);
  private ctx: PresenceContext = { working: false, mode: null, workspaceName: null };

  enable(clientId: string): void {
    const id = clientId.trim();
    if (!id) { this.disable(); return; }
    if (this.enabled && this.clientId === id) return;
    this.clientId = id;
    this.enabled = true;
    this.startTimestamp = Date.now();
    this.connect(0);
  }

  disable(): void {
    this.enabled = false;
    this.clearReconnect();
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    if (this.socket) {
      try { this.send(OP_CLOSE, {}); } catch { /* socket already broken */ }
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
  }

  update(ctx: Partial<PresenceContext>): void {
    this.ctx = { ...this.ctx, ...ctx };
    // Any context update counts as activity → leave idle and re-arm the timer.
    this.idle = false;
    this.armIdleTimer();
    if (this.connected) this.scheduleActivity();
  }

  private armIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idle = true;
      if (this.connected) this.setActivity();
    }, IDLE_AFTER_MS);
  }

  // ── connection ──────────────────────────────────────────────────────────────
  private connect(index: number): void {
    if (!this.enabled) return;
    if (index > 9) { this.scheduleReconnect(); return; }

    const sock = net.createConnection(pipePath(index));
    sock.on('connect', () => {
      this.socket = sock;
      this.readBuffer = Buffer.alloc(0);
      this.send(OP_HANDSHAKE, { v: 1, client_id: this.clientId });
    });
    sock.on('data', (chunk) => this.onData(chunk));
    sock.on('error', () => { sock.destroy(); if (this.socket === sock) this.socket = null; });
    sock.on('close', () => {
      const wasActive = this.socket === sock;
      if (this.socket === sock) this.socket = null;
      this.connected = false;
      if (!this.socket && this.enabled) {
        if (wasActive) this.scheduleReconnect();
        else this.connect(index + 1);
      }
    });
  }

  private scheduleReconnect(): void {
    this.clearReconnect();
    if (!this.enabled) return;
    this.reconnectTimer = setTimeout(() => this.connect(0), 10_000);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }

  // ── framing ───────────────────────────────────────────────────────────────
  private send(op: number, payload: unknown): void {
    if (!this.socket) return;
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    const header = Buffer.alloc(8);
    header.writeInt32LE(op, 0);
    header.writeInt32LE(data.length, 4);
    this.socket.write(Buffer.concat([header, data]));
  }

  private onData(chunk: Buffer): void {
    this.readBuffer = Buffer.concat([this.readBuffer, chunk]);
    while (this.readBuffer.length >= 8) {
      const op = this.readBuffer.readInt32LE(0);
      const len = this.readBuffer.readInt32LE(4);
      if (this.readBuffer.length < 8 + len) break;
      const body = this.readBuffer.subarray(8, 8 + len);
      this.readBuffer = this.readBuffer.subarray(8 + len);
      this.handleFrame(op, body);
    }
  }

  private handleFrame(op: number, body: Buffer): void {
    if (op === OP_CLOSE) { this.socket?.destroy(); this.socket = null; this.connected = false; this.scheduleReconnect(); return; }
    if (op !== OP_FRAME) return;
    let msg: { evt?: string } | null = null;
    try { msg = JSON.parse(body.toString('utf8')); } catch { return; }
    if (msg?.evt === 'READY') {
      this.connected = true;
      logger.info('[discord-presence] connected to Discord');
      this.armIdleTimer();
      this.setActivity();
    }
  }

  // ── activity ────────────────────────────────────────────────────────────────
  /** Coalesce rapid updates into at most one frame per window. */
  private scheduleActivity(): void {
    const elapsed = Date.now() - this.lastSendAt;
    if (elapsed >= ACTIVITY_THROTTLE_MS) { this.setActivity(); return; }
    if (this.throttleTimer) return;
    this.throttleTimer = setTimeout(() => {
      this.throttleTimer = null;
      this.setActivity();
    }, ACTIVITY_THROTTLE_MS - elapsed);
  }

  private setActivity(): void {
    if (!this.socket) return;
    this.lastSendAt = Date.now();
    const c = this.ctx;

    const activity: Record<string, unknown> = {
      details: detailsFor(c, this.idle),
      timestamps: { start: this.startTimestamp },
      assets: { large_image: 'vellum', large_text: APP_TITLE },
      instance: false,
    };

    const state = stateFor(c);
    if (state) activity['state'] = state;

    // One button, ours. It used to be "View Repository" pointing at whatever
    // the workspace's origin was — a person's private remote handed to
    // everyone on their friends list (user call 2026-09-13).
    activity['buttons'] = [{ label: `Visit ${APP_TITLE}`, url: SITE_URL }];

    this.send(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: crypto.randomUUID(),
    });
  }
}
