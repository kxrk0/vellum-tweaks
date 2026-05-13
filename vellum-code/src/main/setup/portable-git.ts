/**
 * Portable Git auto-installer (Windows only).
 *
 * Why: Vellum's agent shell defaults to Git Bash for `&&` semantics, glob
 * expansion, and parity with Unix transcripts. On Windows machines that
 * don't ship with Git for Windows installed, agent commands fall back to
 * Windows PowerShell 5.1 which can't run `cmd1 && cmd2` chains — every
 * other reply from the model produces a broken command.
 *
 * Fix: on the first launch where we detect Windows + no system Git Bash,
 * fetch PortableGit's self-extracting archive from the official Git for
 * Windows GitHub release and unpack it into the app's userData dir. The
 * extracted bash.exe is then offered up by `findGitBash()` as the agent
 * shell, transparently.
 *
 * The download is ~50MB and runs once. Subsequent launches detect the
 * already-extracted directory and skip the network call entirely. On
 * non-Windows platforms this module is a no-op.
 *
 * Failures (offline, GitHub down, AV blocking the .exe) degrade silently
 * to the existing shell resolution chain (system Git Bash → pwsh → PS5),
 * so an install failure never bricks the app.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as cp from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { app, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';
import { resetAgentShellCache } from '../terminal/manager';
import type { PortableGitStatus } from '@shared/types';

/**
 * Pinned to a stable release. Bumping this triggers a re-download on
 * the next launch — keep moves intentional so a flaky upstream doesn't
 * silently degrade every user. Hash check would be nice, but the
 * self-extractor is signed and the URL is HTTPS, so for now we trust
 * the GitHub release.
 */
const PORTABLE_GIT_VERSION = '2.47.1';
const PORTABLE_GIT_URL =
  `https://github.com/git-for-windows/git/releases/download/v${PORTABLE_GIT_VERSION}.windows.1/PortableGit-${PORTABLE_GIT_VERSION}-64-bit.7z.exe`;

function portableGitDir(): string {
  return path.join(app.getPath('userData'), 'portable-git');
}

export function portableGitBashPath(): string {
  return path.join(portableGitDir(), 'bin', 'bash.exe');
}

async function pathExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

/* ------------------------------------------------------------------ */
/* Status — surfaced over IPC so the renderer can show progress UI    */
/* ------------------------------------------------------------------ */

interface InternalStatus {
  state: 'idle' | 'checking' | 'downloading' | 'extracting' | 'installed' | 'failed' | 'unsupported';
  downloadedBytes: number;
  totalBytes: number;
  /** Resolved bash.exe path once installed. */
  bashPath: string | null;
  /** Last error message when state === 'failed'. */
  error: string | null;
}

let status: InternalStatus = {
  state: process.platform === 'win32' ? 'idle' : 'unsupported',
  downloadedBytes: 0,
  totalBytes: 0,
  bashPath: null,
  error: null,
};

const statusListeners = new Set<(s: PortableGitStatus) => void>();

function snapshot(): PortableGitStatus {
  return {
    state: status.state,
    downloadedBytes: status.downloadedBytes,
    totalBytes: status.totalBytes,
    bashPath: status.bashPath,
    error: status.error,
  };
}

function emit(): void {
  const snap = snapshot();
  for (const cb of statusListeners) {
    try { cb(snap); } catch { /* ignore listener throws */ }
  }
}

export function getPortableGitStatus(): PortableGitStatus {
  return snapshot();
}

export function subscribePortableGitStatus(cb: (s: PortableGitStatus) => void): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}

/* ------------------------------------------------------------------ */
/* Entry point                                                          */
/* ------------------------------------------------------------------ */

let installInFlight: Promise<string | null> | null = null;

/**
 * Resolve a portable bash.exe path, downloading + extracting on first
 * call if necessary. Returns null on non-Windows or on install failure.
 * Safe to call repeatedly — subsequent calls return the cached path.
 */
/** Probe the well-known system Git for Windows locations. Mirrors the
 *  candidate list in terminal/manager.ts → findGitBash, kept here to
 *  avoid pulling the full manager module just for a path lookup. */
async function findSystemGitBash(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'bash.exe'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (await pathExists(c)) return c;
  }
  return null;
}

export async function ensurePortableGit(): Promise<string | null> {
  if (process.platform !== 'win32') return null;

  // Cached install — bash.exe already on disk from a previous run.
  const bashPath = portableGitBashPath();
  if (await pathExists(bashPath)) {
    if (status.state !== 'installed') {
      status = { ...status, state: 'installed', bashPath };
      emit();
    }
    return bashPath;
  }

  // Don't run the auto-installer when the user already has Git for
  // Windows installed system-wide — that path is fresher and lives
  // outside our cache anyway.
  const system = await findSystemGitBash();
  if (system) {
    status = { ...status, state: 'installed', bashPath: system };
    emit();
    return system;
  }

  if (installInFlight) return installInFlight;

  installInFlight = doInstall().finally(() => {
    installInFlight = null;
  });
  return installInFlight;
}

async function doInstall(): Promise<string | null> {
  const dir = portableGitDir();
  await fs.mkdir(dir, { recursive: true });
  const downloadPath = path.join(dir, 'PortableGit-installer.7z.exe');

  status = { state: 'checking', downloadedBytes: 0, totalBytes: 0, bashPath: null, error: null };
  emit();

  logger.info(`[portable-git] downloading ${PORTABLE_GIT_URL}`);

  try {
    const res = await fetch(PORTABLE_GIT_URL);
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const total = Number(res.headers.get('content-length') ?? 0);
    status = { ...status, state: 'downloading', totalBytes: total };
    emit();

    const out = createWriteStream(downloadPath);
    const reader = res.body.getReader();
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out.write(value);
      received += value.byteLength;
      // Throttle status emissions to ~10 Hz to keep IPC chatter sane.
      if (received - status.downloadedBytes > 64 * 1024) {
        status = { ...status, downloadedBytes: received };
        emit();
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
    status = { ...status, downloadedBytes: received, totalBytes: received || total };
    emit();

    logger.info(`[portable-git] extracting to ${dir}`);
    status = { ...status, state: 'extracting' };
    emit();

    // PortableGit's self-extractor flags:
    //   -y         skip the EULA / "are you sure" prompts
    //   -o<dir>    target directory (NO space between -o and the path)
    //   -gm2       no GUI, exit when done (some 7z installers; safe to pass)
    await new Promise<void>((resolve, reject) => {
      const proc = cp.spawn(downloadPath, ['-y', `-o${dir}`], {
        detached: false,
        stdio: 'ignore',
        windowsHide: true,
      });
      proc.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`extractor exited with code ${code}`))
      );
      proc.on('error', reject);
    });

    // Drop the installer payload — extraction copy already on disk.
    await fs.unlink(downloadPath).catch(() => undefined);

    if (!(await pathExists(portableGitBashPath()))) {
      throw new Error('extraction completed but bash.exe was not produced');
    }

    logger.info(`[portable-git] installed (bash at ${portableGitBashPath()})`);
    status = {
      state: 'installed',
      downloadedBytes: received,
      totalBytes: received || total,
      bashPath: portableGitBashPath(),
      error: null,
    };
    emit();
    // Invalidate the agent's cached shell pick so the next execute_command
    // call upgrades from PowerShell to the freshly-extracted bash without
    // waiting for the next launch.
    resetAgentShellCache();
    return portableGitBashPath();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('[portable-git] install failed:', message);
    status = { ...status, state: 'failed', error: message };
    emit();
    // Best-effort cleanup so a half-downloaded installer doesn't block
    // a future retry.
    await fs.unlink(downloadPath).catch(() => undefined);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                  */
/* ------------------------------------------------------------------ */

export function registerPortableGitHandlers(getWindow: () => BrowserWindow | null): void {
  const { ipcMain } = require('electron') as typeof import('electron');

  ipcMain.handle(IPC.PortableGit.Status, () => snapshot());

  ipcMain.handle(IPC.PortableGit.Install, async () => {
    return ensurePortableGit();
  });

  // Push status to renderer whenever it changes.
  subscribePortableGitStatus((s) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(IPC.PortableGit.Changed, s);
  });
}
