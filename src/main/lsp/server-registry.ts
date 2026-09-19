/**
 * server-registry.ts — maps file extensions to language server configs and
 * manages per-(workspace, language) LspClient instances.
 *
 * Servers are spawned lazily on first relevant file open.
 * Detection uses `which` (Unix) / `where.exe` (Windows) to probe PATH.
 * When a server binary is absent, the registry emits a "missing" hint so the
 * renderer can surface the install banner — no auto-install is performed.
 */

import { execSync } from 'node:child_process';
import * as path from 'node:path';
import { LspClient } from './lsp-client';

// ── Server definition ─────────────────────────────────────────────────────────

export interface ServerDefinition {
  /** Human-readable language name shown in install hints. */
  languageName: string;
  /** Monaco / TextMate language ID. */
  languageId: string;
  /** The executable to probe for on PATH. */
  binary: string;
  /** argv passed to the binary (first element is binary itself). */
  args: readonly string[];
  /** Install hint shown in the "missing server" banner. */
  installHint: string;
}

/** All recognized language server configurations, keyed by file extension. */
const SERVER_DEFINITIONS: Readonly<Record<string, ServerDefinition>> = {
  '.py': {
    languageName: 'Python',
    languageId: 'python',
    binary: 'pyright-langserver',
    args: ['--stdio'],
    installHint: 'pip install pyright'
  },
  '.go': {
    languageName: 'Go',
    languageId: 'go',
    binary: 'gopls',
    args: [],
    installHint: 'go install golang.org/x/tools/gopls@latest'
  },
  '.rs': {
    languageName: 'Rust',
    languageId: 'rust',
    binary: 'rust-analyzer',
    args: [],
    installHint: 'rustup component add rust-analyzer'
  },
  '.c': {
    languageName: 'C/C++',
    languageId: 'c',
    binary: 'clangd',
    args: [],
    installHint: 'Install clangd via your system package manager (e.g. apt install clangd)'
  },
  '.cpp': {
    languageName: 'C/C++',
    languageId: 'cpp',
    binary: 'clangd',
    args: [],
    installHint: 'Install clangd via your system package manager (e.g. apt install clangd)'
  },
  '.h': {
    languageName: 'C/C++',
    languageId: 'c',
    binary: 'clangd',
    args: [],
    installHint: 'Install clangd via your system package manager (e.g. apt install clangd)'
  },
  '.lua': {
    languageName: 'Lua',
    languageId: 'lua',
    binary: 'lua-language-server',
    args: [],
    installHint: 'Install lua-language-server from https://github.com/LuaLS/lua-language-server'
  }
};

// ── Binary detection ──────────────────────────────────────────────────────────

const detectionCache = new Map<string, string | null>();

/**
 * Resolves a binary to its absolute path via `where.exe` (Windows) or `which`
 * (Unix).  Returns null if not found.  Results are cached for the process
 * lifetime — binary presence doesn't change mid-session.
 */
function resolveBinary(binary: string): string | null {
  const cached = detectionCache.get(binary);
  if (cached !== undefined) return cached;

  const cmd = process.platform === 'win32' ? `where.exe "${binary}"` : `which "${binary}"`;
  try {
    const out = execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
    // `where.exe` may return multiple lines; take the first.
    const resolved = out.split(/\r?\n/)[0]?.trim() ?? null;
    detectionCache.set(binary, resolved ?? null);
    return resolved ?? null;
  } catch {
    detectionCache.set(binary, null);
    return null;
  }
}

// ── Install-hint notification ─────────────────────────────────────────────────

// The shared DTO under this file's name: this hint is broadcast to the
// renderer, so it was always the shared one — written twice, documented once.
export type { LspMissingServerHint as MissingServerHint } from '@shared/types';
import type { LspMissingServerHint as MissingServerHint } from '@shared/types';

type MissingServerListener = (hint: MissingServerHint) => void;

// ── ServerRegistry ────────────────────────────────────────────────────────────

export class ServerRegistry {
  /** Active clients: key = `${workspaceRoot}\0${extension}`. A `null` value is a
   *  tombstone — the binary was absent, so we've already emitted the missing
   *  hint and won't re-probe/re-emit for that extension this session. */
  private clients = new Map<string, LspClient | null>();
  private onMissingListeners: MissingServerListener[] = [];
  private workspaceRoot: string | null = null;

  // ── Configuration ─────────────────────────────────────────────────────────

  setWorkspace(root: string): void {
    if (this.workspaceRoot === root) return;
    this.workspaceRoot = root;
    this._stopAll();
  }

  onMissingServer(fn: MissingServerListener): void {
    this.onMissingListeners.push(fn);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Returns an active, initialized LspClient for the given file, spawning one
   * if necessary. Returns null for unregistered extensions or absent binaries.
   */
  async clientForFile(filePath: string): Promise<LspClient | null> {
    const ext = path.extname(filePath).toLowerCase();
    const def = SERVER_DEFINITIONS[ext];
    if (!def || !this.workspaceRoot) return null;

    const key = `${this.workspaceRoot}\0${ext}`;
    const existing = this.clients.get(key);
    if (existing && existing.isRunning()) return existing;

    const binaryPath = resolveBinary(def.binary);
    if (!binaryPath) {
      // Emit the missing-server hint only the FIRST time this extension is seen.
      // The bug: `!existing` couldn't tell a `null` tombstone (already emitted)
      // from an absent key — both are falsy — so the install banner re-fired on
      // EVERY file open of that language. `has(key)` distinguishes them.
      if (!this.clients.has(key)) {
        const hint: MissingServerHint = {
          languageName: def.languageName,
          extension: ext,
          installHint: def.installHint
        };
        for (const fn of this.onMissingListeners) fn(hint);
        this.clients.set(key, null); // tombstone — suppress further hints
      }
      return null;
    }

    const args = [binaryPath, ...def.args];
    const client = new LspClient(args[0] ?? binaryPath, args.slice(1), this.workspaceRoot);
    this.clients.set(key, client);

    await client.start();
    return client;
  }

  /**
   * Returns the language ID for a file extension, or null if not registered.
   * Useful for constructing textDocument/didOpen notifications.
   */
  languageIdForFile(filePath: string): string | null {
    const ext = path.extname(filePath).toLowerCase();
    return SERVER_DEFINITIONS[ext]?.languageId ?? null;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  async stopAll(): Promise<void> {
    await this._stopAll();
  }

  private async _stopAll(): Promise<void> {
    const stopping: Promise<void>[] = [];
    for (const client of this.clients.values()) {
      if (client) stopping.push(client.stop().catch(() => undefined));
    }
    this.clients.clear();
    await Promise.all(stopping);
  }
}
