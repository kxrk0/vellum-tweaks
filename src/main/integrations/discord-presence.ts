/**
 * Native Discord Rich Presence for Vellum. Speaks Discord's local IPC protocol
 * directly over the platform pipe (no third-party extension, no heavy deps), so
 * the presence shows "Vellum Code" with our own application branding.
 *
 * Activity model mirrors iCrawl/discord-vscode (MIT): a large language icon, a
 * small editor badge, file/line/problem text, elapsed time, an idle state, and a
 * "View Repository" button. Language icons are served as external image URLs
 * from the discord-vscode asset set, so no per-language asset upload is needed.
 */
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { logger } from '../core/logger';
import LANG from './discord-languages.json';

/** Vellum's own Discord application id — shows "Vellum Code" branding. Public. */
export const VELLUM_DISCORD_CLIENT_ID = '1520855089118449865';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

/** Min gap between SET_ACTIVITY frames — Discord rate-limits ~5 per 20 s. */
const ACTIVITY_THROTTLE_MS = 2_000;
/** Switch to "Idling" after this much inactivity. */
const IDLE_AFTER_MS = 10 * 60_000;

const ICON_BASE = 'https://raw.githubusercontent.com/iCrawl/discord-vscode/master/assets/icons/';
const KNOWN_EXTENSIONS: Record<string, { image: string }> = LANG.KNOWN_EXTENSIONS;
const KNOWN_LANGUAGES: { image: string; language: string }[] = LANG.KNOWN_LANGUAGES;

interface PresenceContext {
  editorPath: string | null;
  languageId: string | null;
  workspaceName: string | null;
  line: number | null;
  lineCount: number | null;
  errorCount: number | null;
  gitRemoteUrl: string | null;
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

/** Map a file to a discord-vscode icon key (by extension, then language id). */
function resolveIconKey(filePath: string, languageId: string | null): string {
  const filename = path.basename(filePath);
  const extKey = Object.keys(KNOWN_EXTENSIONS).find((key) => {
    if (filename.endsWith(key)) return true;
    const m = /^\/(.*)\/([gimy]+)$/.exec(key);
    if (!m) return false;
    try { return new RegExp(m[1]!, m[2]!).test(filename); } catch { return false; }
  });
  if (extKey) return KNOWN_EXTENSIONS[extKey]!.image;
  const byLang = KNOWN_LANGUAGES.find((l) => l.language === languageId);
  return byLang?.image ?? 'text';
}

/** Normalise a git remote (ssh / https-with-creds) to a clean browseable URL. */
function normalizeRemote(url: string): string | null {
  let u = url.trim();
  if (!u) return null;
  if (u.startsWith('git@') || u.startsWith('ssh://')) {
    u = u.replace('ssh://', '').replace('git@', 'https://').replace(/:(?=[^/])/, '/');
  } else {
    u = u.replace(/(https:\/\/)([^@]*)@(.*)$/, '$1$3');
  }
  u = u.replace(/\.git$/, '');
  return u.startsWith('http') ? u : null;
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
  private ctx: PresenceContext = {
    editorPath: null, languageId: null, workspaceName: null,
    line: null, lineCount: null, errorCount: null, gitRemoteUrl: null,
  };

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

  /** Hide secret-ish filenames from a public Discord status. */
  private safeFileLabel(p: string): string {
    const name = path.basename(p);
    const sensitive = /(^\.)|(\.env)|secret|password|credential|\.pem$|\.key$|token|\.p12$|id_rsa/i;
    return sensitive.test(name) ? 'a file' : name;
  }

  // ── activity ────────────────────────────────────────────────────────────────
  /** Coalesce rapid updates (cursor moves) into at most one frame per window. */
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
    const editing = !this.idle && !!c.editorPath;

    const assets: Record<string, unknown> = editing
      ? {
          large_image: ICON_BASE + resolveIconKey(c.editorPath!, c.languageId) + '.png',
          large_text: c.languageId ? `Editing a ${c.languageId} file` : 'Editing',
          small_image: 'vellum',
          small_text: 'Vellum Code',
        }
      : { large_image: 'vellum', large_text: 'Vellum Code' };

    const activity: Record<string, unknown> = {
      details: editing ? `Editing ${this.safeFileLabel(c.editorPath!)}` : 'Idling',
      timestamps: { start: this.startTimestamp },
      assets,
      instance: false,
    };

    if (editing) {
      const parts: string[] = [];
      if (c.workspaceName) parts.push(c.workspaceName);
      if (c.line) parts.push(`Line ${c.line}${c.lineCount ? ` of ${c.lineCount}` : ''}`);
      if (typeof c.errorCount === 'number') {
        parts.push(c.errorCount === 0 ? 'No problems' : `${c.errorCount} problem${c.errorCount > 1 ? 's' : ''}`);
      }
      if (parts.length) activity['state'] = parts.join(' · ');
    }

    const repo = c.gitRemoteUrl ? normalizeRemote(c.gitRemoteUrl) : null;
    if (repo) activity['buttons'] = [{ label: 'View Repository', url: repo }];

    this.send(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: crypto.randomUUID(),
    });
  }
}
