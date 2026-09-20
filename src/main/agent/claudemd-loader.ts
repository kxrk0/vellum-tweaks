/**
 * ClaudeMdLoader — cascade loader for CLAUDE.md instruction files.
 *
 * Load order (each appended in sequence):
 *   1. ~/.vellum/CLAUDE.md            — global user instructions  (source: 'global')
 *   2. ancestor directories (root→ws) — parent CLAUDE.md files    (source: 'ancestor')
 *   3. <workspaceRoot>/CLAUDE.md      — project instructions       (source: 'project')
 *   4. <workspaceRoot>/CLAUDE.md.local — gitignored override       (source: 'local')
 *
 * NOTE: Sub-directory CLAUDE.md files (below workspaceRoot) are intentionally
 * skipped in Phase 5. Lazy per-directory loading is deferred to a later phase.
 *
 * @-include resolution:
 *   Lines of the form `@path/to/file` are replaced with the file's content,
 *   recursively. Relative paths resolve against the importing file's directory.
 *   Max recursion depth: MAX_INCLUDE_HOPS (5). Cycle detection via a visited Set.
 */

import * as fs from 'node:fs/promises';
import { guardWatcher } from '../core/watch-guard';
import * as path from 'node:path';
import * as os from 'node:os';
import type { BrowserWindow } from 'electron';
import type { ClaudeMdFragment, ClaudeMdLoaded, ClaudeMdSource } from '@shared/types';
import { IPC } from '@shared/ipc-channels';
import { tokenizerFor } from './tokenize';

const MAX_INCLUDE_HOPS = 5;
/** Debounce window for file-watcher re-loads (ms). */
const WATCH_DEBOUNCE_MS = 300;

/** What this needs of a hook manager: to be able to announce a load. */
export interface InstructionsHookTarget {
  fire(event: 'InstructionsLoaded', payload: Record<string, unknown>): Promise<unknown>;
}

export class ClaudeMdLoader {
  private cache: ClaudeMdLoaded = { fragments: [], totalTokens: 0 };
  /** Chokidar FSWatcher, if available. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private watcher: any | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private watchedRoot: string | null = null;

  private hooks: InstructionsHookTarget | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  /**
   * Attach the hook manager, so a load announces itself as
   * `InstructionsLoaded`. Optional: an unattached loader behaves exactly as
   * it did before, which is what every test of the cascade itself relies on.
   */
  setHooks(hooks: InstructionsHookTarget | null): void {
    this.hooks = hooks;
  }

  /**
   * Re-scan the cascade and return the merged result. Result is cached;
   * subsequent calls return the cache until a watcher invalidation fires.
   */
  async load(workspaceRoot: string | null): Promise<ClaudeMdLoaded> {
    const fragments = await this.scan(workspaceRoot);
    const totalTokens = fragments.reduce((s, f) => s + f.tokens, 0);
    this.cache = { fragments, totalTokens };
    this.announce(workspaceRoot);
    return this.cache;
  }

  /** Latest cached snapshot (sync). Safe to call without await. */
  getCached(): ClaudeMdLoaded {
    return this.cache;
  }

  /**
   * Start (or restart) watching the CLAUDE.md files for the given root.
   * No-op when chokidar is unavailable — first-load still works.
   */
  watch(workspaceRoot: string | null): void {
    this.watchedRoot = workspaceRoot;
    // Kick an initial load so the cache is warm before the agent's first turn.
    this.load(workspaceRoot).catch(() => {/* non-fatal */});
    this.startWatcher(workspaceRoot);
  }

  /** Tear down watchers and clear state. */
  dispose(): void {
    this.stopWatcher();
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.cache = { fragments: [], totalTokens: 0 };
  }

  // ---------------------------------------------------------------------------
  // Private — scan
  // ---------------------------------------------------------------------------

  private async scan(workspaceRoot: string | null): Promise<ClaudeMdFragment[]> {
    const fragments: ClaudeMdFragment[] = [];

    // 1. Global — CLAUDE.md then AGENTS.md
    const globalDir = path.join(os.homedir(), '.vellum');
    await this.tryLoad(path.join(globalDir, 'CLAUDE.md'), 'global', fragments);
    await this.tryLoad(path.join(globalDir, 'AGENTS.md'), 'global', fragments);

    if (workspaceRoot) {
      // 2. Ancestor directories (from filesystem root down to parent of workspaceRoot)
      const ancestors = this.ancestorPaths(workspaceRoot);
      for (const dir of ancestors) {
        await this.tryLoad(path.join(dir, 'CLAUDE.md'), 'ancestor', fragments);
        await this.tryLoad(path.join(dir, 'AGENTS.md'), 'ancestor', fragments);
      }

      // 3. Project — CLAUDE.md then AGENTS.md
      await this.tryLoad(path.join(workspaceRoot, 'CLAUDE.md'), 'project', fragments);
      await this.tryLoad(path.join(workspaceRoot, 'AGENTS.md'), 'project', fragments);

      // 4. Local override — CLAUDE.md.local then AGENTS.md.local
      await this.tryLoad(path.join(workspaceRoot, 'CLAUDE.md.local'), 'local', fragments);
      await this.tryLoad(path.join(workspaceRoot, 'AGENTS.md.local'), 'local', fragments);
    }

    return fragments;
  }

  /**
   * Attempt to read a file at `filePath`. On success, resolve @-includes and
   * push a fragment. Silently skips missing files.
   */
  private async tryLoad(
    filePath: string,
    source: ClaudeMdSource,
    out: ClaudeMdFragment[]
  ): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf-8');
    } catch {
      return; // file doesn't exist — normal, skip
    }

    const body = await this.resolveIncludes(raw, filePath, new Set([filePath]), 0);
    const tokenize = tokenizerFor('anthropic', '');
    const tokens = tokenize(body);
    out.push({ path: filePath, source, body, tokens });
  }

  /**
   * Walk the text and replace `@some/path` occurrences with file contents.
   * Only lines where the first non-space character is `@` are treated as
   * include directives — inline `@` mentions in prose are left alone.
   */
  private async resolveIncludes(
    text: string,
    fromFile: string,
    visited: Set<string>,
    depth: number
  ): Promise<string> {
    if (depth >= MAX_INCLUDE_HOPS) return text;

    const fromDir = path.dirname(fromFile);
    const lines = text.split(/\r?\n/);
    const resolved: string[] = [];

    for (const line of lines) {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('@')) {
        const includePath = trimmed.slice(1).trim();
        if (includePath.length > 0) {
          const abs = path.isAbsolute(includePath)
            ? includePath
            : path.resolve(fromDir, includePath);

          if (!visited.has(abs)) {
            let includedRaw: string | null = null;
            try {
              includedRaw = await fs.readFile(abs, 'utf-8');
            } catch {
              // File not found — keep the original @-line as a comment.
              resolved.push(line);
              continue;
            }
            visited.add(abs);
            const inner = await this.resolveIncludes(includedRaw, abs, visited, depth + 1);
            visited.delete(abs);
            resolved.push(inner);
            continue;
          }
          // Cycle — skip silently rather than infinitely recurse.
          continue;
        }
      }
      resolved.push(line);
    }

    return resolved.join('\n');
  }

  /**
   * Returns all ancestor directories of `workspaceRoot`, from the filesystem
   * root downward, *excluding* workspaceRoot itself (it's loaded separately as
   * 'project').
   */
  private ancestorPaths(workspaceRoot: string): string[] {
    const parts = workspaceRoot.split(path.sep).filter(Boolean);
    const dirs: string[] = [];

    for (let i = 1; i < parts.length; i++) {
      const dir = path.sep + parts.slice(0, i).join(path.sep);
      dirs.push(dir);
    }

    // On Windows the first "part" is a drive letter like "C:".
    // path.join handles this correctly; re-derive from workspaceRoot instead.
    const ancestors: string[] = [];
    let current = path.dirname(workspaceRoot);
    while (current !== path.dirname(current)) {
      ancestors.unshift(current);
      current = path.dirname(current);
    }
    ancestors.unshift(current); // filesystem root

    // Exclude workspaceRoot itself.
    return ancestors.filter((d) => d !== workspaceRoot);
  }

  // ---------------------------------------------------------------------------
  // Private — file watcher
  // ---------------------------------------------------------------------------

  private startWatcher(workspaceRoot: string | null): void {
    this.stopWatcher();

    // Build the list of paths to watch.
    const globalDir = path.join(os.homedir(), '.vellum');
    const paths: string[] = [
      path.join(globalDir, 'CLAUDE.md'),
      path.join(globalDir, 'AGENTS.md'),
    ];
    if (workspaceRoot) {
      paths.push(path.join(workspaceRoot, 'CLAUDE.md'));
      paths.push(path.join(workspaceRoot, 'AGENTS.md'));
      paths.push(path.join(workspaceRoot, 'CLAUDE.md.local'));
      paths.push(path.join(workspaceRoot, 'AGENTS.md.local'));
    }

    let chokidar: typeof import('chokidar') | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      chokidar = require('chokidar') as typeof import('chokidar');
    } catch {
      // chokidar not available — file watching disabled; loader still works on first load.
      return;
    }

    this.watcher = guardWatcher(
      chokidar.watch(paths, {
      ignoreInitial: true,
      persistent: false
    }),
      'claude.md cascade'
    );

    const onChange = (): void => {
      if (this.debounceTimer !== null) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        this.load(this.watchedRoot).then(() => {
          this.broadcast();
        }).catch(() => {/* non-fatal */});
      }, WATCH_DEBOUNCE_MS);
    };

    this.watcher.on('add', onChange);
    this.watcher.on('change', onChange);
    this.watcher.on('unlink', onChange);
  }

  private stopWatcher(): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {/* ignore */}
      this.watcher = null;
    }
  }

  /**
   * Tell the user's automations what the agent is now being told.
   *
   * Fired from `load()` because that is the one place the cascade is ever
   * scanned — `watch()`, the debounced re-read after an edit, and both CLI
   * paths at boot all arrive here — so the three hosts need to hand over a
   * manager and nothing else.
   *
   * Paths and counts travel; BODIES do not. The payload is serialised to the
   * stdin of a user's shell command, and the cascade is a user's private
   * instructions running to tens of kilobytes. `name` joins the files because
   * `HookManager.matches` regex-tests `name` first, so a hook scoped to one
   * file is written the way a tool matcher is.
   *
   * A load that found NOTHING still announces, with `count: 0`. Suppressing
   * it would make "this folder has no instructions" unobservable, which is
   * exactly what an automation that installs one would watch for.
   */
  private announce(workspaceRoot: string | null): void {
    const hooks = this.hooks;
    if (!hooks) return;
    const files = this.cache.fragments.map((f) => f.path);
    void Promise.resolve(
      hooks.fire('InstructionsLoaded', {
        name: files.join(path.delimiter),
        root: workspaceRoot,
        files,
        sources: this.cache.fragments.map((f) => f.source),
        count: this.cache.fragments.length,
        tokens: this.cache.totalTokens,
      })
    ).catch(() => {
      /* a user's automation failing is not the cascade's problem */
    });
  }

  private broadcast(): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.ClaudeMd.Changed, this.cache);
    }
  }
}
