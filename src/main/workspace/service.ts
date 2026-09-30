import { app, dialog } from 'electron';
import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import type { SearchOpts, SearchMatch, SearchOutcome } from '@shared/types';
import { classifyWriteTarget, fromShellPath, isForbiddenWrite, isUnder, type WriteTarget } from './write-scope';
import { logger } from '../core/logger';
import { canonicalRoot } from './canonical-root';

function safeRealpath(p: string): string | null {
  try {
    return fsSync.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** Resolve symlinks through the deepest EXISTING ancestor of `p` (the leaf may
 *  not exist yet for create/rename targets), then re-append the non-existent
 *  remainder. Falls back to the lexical path when nothing exists. */
function canonicalize(p: string): string {
  let existing = p;
  let remainder = '';
  while (!fsSync.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return p;
    remainder = remainder
      ? path.join(path.basename(existing), remainder)
      : path.basename(existing);
    existing = parent;
  }
  const real = safeRealpath(existing) ?? existing;
  return remainder ? path.join(real, remainder) : real;
}

export type { SearchOpts, SearchMatch, SearchOutcome };

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface FlatFileEntry {
  name: string;
  path: string;
}

/**
 * WorkspaceService — manages the single open folder, file I/O, and search.
 * All paths returned to the renderer are relative to currentRoot when possible.
 */
export class WorkspaceService {
  private currentRoot: string | null = null;
  /** Read-only secondary roots (multi-root, Cursor-style). Reachable through
   *  `//<name>/<rel>` pseudo-paths via resolveReadPath; write tools resolve
   *  through resolvePath, which knows nothing about these — so an attached
   *  root is structurally unwritable. */
  private attachedRoots: string[] = [];

  async openFolder(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Open Folder'
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const chosen = result.filePaths[0];
    if (!chosen) return null;
    // Route through setRoot (monkey-patched in main/index.ts) so opening a
    // folder rewires every subsystem — git poller, LSP, index, CLAUDE.md,
    // rules, memory. A raw assignment left the workspace half-activated: the
    // path changed but nothing bound to it (user report 2026-07-06).
    this.setRoot(chosen);
    return chosen;
  }

  /**
   * Bind the root, and answer whether it was bound. A caller that rebinds
   * anything after this must ask: the refusal below leaves the previous root
   * in place, and rebinding the rest onto the refused path splits the app
   * across two folders.
   */
  setRoot(absolutePath: string): boolean {
    // The root is the one fact every subsystem downstream trusts: git — whose
    // factory THROWS on a directory that is not there — plus the watchers, LSP
    // and the index. A project folder can be renamed or deleted between
    // sessions while chats still point at it, so the check belongs HERE, at the
    // chokepoint, and not only at the two callers that happened to remember it
    // (boot restore, OpenAtPath). Refusing leaves the previous root in place,
    // which is strictly better than half-activating a folder that is not there:
    // the wired-up override in main/index.ts runs synchronously, so a throw in
    // it aborted `chat-sessions:switch` and left the renderer unbound.
    if (!absolutePath || !path.isAbsolute(absolutePath)) return false;
    // ONE spelling from here down. Everything that identifies a project takes
    // this string — the metrics store keys three maps on it and
    // `workspaceIdFromPath` hashes it for the chat list, the memory
    // directory, the vector index and background tasks — and on Windows the
    // same folder arrives two ways, because a POSIX shell rewrites
    // `--workspace` into `C:/Users/…` while `process.cwd()` and the folder
    // dialog give `C:\Users\…`. Measured in this machine's own
    // `tool-metrics.json`: both spellings of this repository, side by side.
    const canonical = canonicalRoot(absolutePath);
    try {
      if (!fsSync.statSync(canonical).isDirectory()) return false;
    } catch {
      // Gone, unreadable, or not a real path — this is not a root.
      return false;
    }
    const changed = this.currentRoot !== canonical;
    this.currentRoot = canonical;
    if (changed) this.emitRootChanged(canonical);
    return true;
  }

  /** Detach from any repo — project-less chat. Tools that need a root then
   *  no-op/refuse; general conversation still works. */
  clearRoot(): void {
    const changed = this.currentRoot !== null;
    this.currentRoot = null;
    if (changed) this.emitRootChanged(null);
  }

  private rootListeners = new Set<(root: string | null) => void>();

  /** Fires whenever the primary root actually changes (setRoot/clearRoot). */
  onRootChanged(cb: (root: string | null) => void): () => void {
    this.rootListeners.add(cb);
    return () => this.rootListeners.delete(cb);
  }

  private emitRootChanged(root: string | null): void {
    for (const cb of this.rootListeners) {
      try { cb(root); } catch { /* listener errors must not break setRoot */ }
    }
  }

  getRoot(): string | null {
    return this.currentRoot;
  }

  /** Replace the attached (read-only) root set. Canonicalises, drops the
   *  primary root and basename collisions (the pseudo-path namespace is
   *  keyed by basename, so two "lib" folders can't both be addressed). */
  setAttachedRoots(roots: string[]): void {
    const primary = this.currentRoot ? path.resolve(this.currentRoot) : null;
    const home = os.homedir();
    const seen = new Set<string>();
    const next: string[] = [];
    for (const r of roots) {
      const canon = path.resolve(r);
      if (canon === primary) continue;
      // A credential directory is no more readable than it is writable, and an
      // attached root is a READ mount the file map advertises to the model.
      // The same list that refuses a write to ~/.ssh refuses to mount it.
      if (isForbiddenWrite(canon, home)) {
        logger.warn(`Refused to attach ${canon}: system or credential directory.`);
        continue;
      }
      const name = path.basename(canon);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      next.push(canon);
    }
    this.attachedRoots = next;
    this.invalidateAllFilesCache();
  }

  getAttachedRoots(): Array<{ name: string; path: string }> {
    return this.attachedRoots.map((r) => ({ name: path.basename(r), path: r }));
  }

  /**
   * Register the one directory holding overflowed tool output.
   *
   * Deliberately NOT an attached root: those are user folders, they show up in
   * `getAllFiles`, and the model can browse them. This is a single fixed
   * directory reachable only by an exact `//<mount>/<file>` read — no listing,
   * no writes, no traversal (the filename may not contain a separator).
   */
  setManagedReadDir(mount: string, dir: string): void {
    this.managedRead = { mount, dir: path.resolve(dir) };
  }

  private managedRead: { mount: string; dir: string } | null = null;

  /** Resolve `//<mount>/<file>` against the managed dir, or null if not one. */
  private resolveManagedRead(relOrAbs: string): string | null {
    const managed = this.managedRead;
    if (!managed) return null;
    const m = new RegExp(`^//${managed.mount}/([^/\\\\]+)$`).exec(relOrAbs);
    if (!m) return null;
    return path.join(managed.dir, m[1]!);
  }

  /**
   * Read-only path resolution: `//<name>/<rel>` addresses an attached root;
   * anything else falls through to the primary-root resolvePath. Escape
   * attempts out of the attached root are rejected with the same separator-
   * boundary check the primary guard uses. NEVER call this from a write
   * tool — the read/write asymmetry is the security property.
   */
  resolveReadPath(relOrAbs: string): string {
    const managed = this.resolveManagedRead(relOrAbs);
    if (managed) return managed;
    const ext = /^\/\/([^/\\]+)[/\\](.+)$/.exec(relOrAbs);
    if (ext) {
      const name = ext[1]!;
      const rel = ext[2]!;
      const root = this.attachedRoots.find((r) => path.basename(r) === name);
      if (!root) throw new Error(`No attached folder named "${name}".`);
      const resolved = path.resolve(root, rel);
      if (!isUnder(resolved, root)) {
        throw new Error('Path escapes the attached folder.');
      }
      return resolved;
    }
    return this.resolvePath(relOrAbs);
  }

  resolvePath(relOrAbs: string): string {
    if (!this.currentRoot) throw new Error('No workspace folder open.');
    // The agent's shell is Git Bash, so the paths it SEES are `/c/Users/…`,
    // and read_file's schema invites an absolute one. Handed to path.resolve
    // that becomes `C:\c\Users\…` — outside every root, for a file in the
    // middle of the project. The write path has translated this since
    // 2026-09-14; the read path is the same machine and the same spelling.
    // Off win32 it is a no-op, so a POSIX `/c/...` stays what it is.
    const spelled = fromShellPath(relOrAbs);
    // Normalise + resolve so `..` segments collapse and we end up with a
    // single absolute canonical path. Then require it to sit under
    // currentRoot (with a separator boundary so /work and /workspace
    // don't both pass).
    const resolved = path.isAbsolute(spelled)
      ? path.resolve(spelled)
      : path.resolve(this.currentRoot, spelled);
    const rootCanon = path.resolve(this.currentRoot);
    // Case-folded on Windows only: `c:\work` and `C:\Work` are one directory
    // there and two on Linux. A bare `startsWith` refused the first spelling
    // of a path the model had every right to ask for.
    if (!isUnder(resolved, rootCanon)) {
      throw new Error(
        `Path "${relOrAbs}" escapes the workspace root.`
      );
    }
    // The lexical check above can't see symlinks: a link INSIDE the workspace
    // that points OUTSIDE passes it, and every file tool would then follow the
    // link out of the sandbox. Canonicalise both sides and re-check the
    // prefix. Canonicalising the root too keeps a symlinked workspace root
    // (macOS /tmp, junctioned project dirs) working.
    const rootReal = canonicalize(rootCanon);
    const canonical = canonicalize(resolved);
    if (!isUnder(canonical, rootReal)) {
      throw new Error(
        `Path "${relOrAbs}" escapes the workspace root through a symlink.`
      );
    }
    return resolved;
  }

  /**
   * List a directory, saying whether the cap cut it short.
   *
   * `listFiles` returns only the entries, which meant a caller could not tell
   * 200 entries from "the first 200 of many" — the same silent-truncation
   * defect `searchFilesDetailed` was built to close. One entry past the cap is
   * collected purely to answer that question, then dropped.
   */
  async listFilesDetailed(
    relPath: string = '.',
    recursive: boolean = true,
    limit: number = DEFAULT_LIST_LIMIT
  ): Promise<{ entries: FileEntry[]; truncated: boolean }> {
    const absPath = this.resolvePath(relPath);
    const probe: FileEntry[] = [];
    await this.collectEntries(absPath, probe, recursive, limit + 1);
    const truncated = probe.length > limit;
    const entries = truncated ? probe.slice(0, limit) : probe;
    const root = this.currentRoot;
    return {
      entries: entries.map((e) => ({
        ...e,
        path: root ? path.relative(root, e.path).replace(/\\/g, '/') : e.path
      })),
      truncated
    };
  }

  /**
   * Files whose PATH matches `query` as a subsequence, best first — the
   * Ctrl+P match, for the agent.
   *
   * A model that knows a file is called something like "compactor" but not
   * where it lives had only two moves: `list_files` recursive, which stops at
   * 200 entries and in a large repo never reaches the file, or a content
   * search for a name that may not appear in any file's text. Cursor gives its
   * agent a dedicated `file_search` for exactly this; folding it into
   * `list_files` keeps the tool count where it is.
   */
  async findFilesByName(query: string, limit = 20): Promise<string[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const all = await this.getAllFiles();
    const scored: Array<{ path: string; score: number }> = [];
    for (const entry of all) {
      const score = subsequenceScore(entry.path.toLowerCase(), needle);
      if (score !== null) scored.push({ path: entry.path, score });
    }
    scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length);
    return scored.slice(0, limit).map((s) => s.path);
  }

  async listFiles(relPath: string = '.', recursive: boolean = true): Promise<FileEntry[]> {
    const absPath = this.resolvePath(relPath);
    const entries: FileEntry[] = [];
    await this.collectEntries(absPath, entries, recursive, DEFAULT_LIST_LIMIT);
    // Return paths relative to workspace root, ALWAYS with forward slashes.
    // These go straight to the model, which puts them back in a JSON tool
    // argument — and a Windows separator is an escape character there. It
    // read `assets\css\style.css` back as `assetscssstyle.css` and reported
    // FileNotFound for a file it had just been shown. Node accepts either
    // separator on the way in, so posix on the way out costs nothing.
    const root = this.currentRoot;
    return entries.map((e) => ({
      ...e,
      path: root ? path.relative(root, e.path).replace(/\\/g, '/') : e.path
    }));
  }

  // ── getAllFiles: flat recursive walk with gitignore + binary skip + cache ──

  private allFilesCache: { files: FlatFileEntry[]; ts: number; root: string } | null = null;
  /**
   * A minute, not a day.
   *
   * This was 24 hours, on the strength of a comment promising a file watcher
   * would keep it honest. No watcher has ever called `invalidateAllFilesCache`
   * — only this service's own FS methods do, plus a snapshot restore. So
   * anything that changed the tree from outside (a `git checkout` through
   * execute_command, an install, the user's own editor) stayed invisible until
   * the app restarted, and `search_files` walks this list: the model was told,
   * definitively, that the repository does not contain a symbol sitting in
   * forty files on the branch it had just checked out.
   *
   * Measured on this repo, a cold walk is 1,286 files in ~150 ms. Once a
   * minute is a price worth paying for a list that is true; every turn is not,
   * which is why the cache stays.
   */
  private readonly CACHE_TTL_MS = 60 * 1000;

  /** Drop the getAllFiles cache. Called by this service's own FS mutators, by
   *  a snapshot restore, and by `execute_command` — the shell is how a tree
   *  changes without going through a write tool. */
  invalidateAllFilesCache(): void {
    this.allFilesCache = null;
  }

  /**
   * Returns a flat, gitignore-respected list of all non-binary files under the
   * current workspace root. Cached for `CACHE_TTL_MS`, or until
   * `invalidateAllFilesCache()` is called.
   */
  async getAllFiles(): Promise<FlatFileEntry[]> {
    const root = this.currentRoot;
    if (!root) return [];

    const now = Date.now();
    if (
      this.allFilesCache &&
      this.allFilesCache.root === root &&
      now - this.allFilesCache.ts < this.CACHE_TTL_MS
    ) {
      return this.allFilesCache.files;
    }

    const ignoreRules = await loadIgnoreRules(root);
    const files: FlatFileEntry[] = [];
    await this.walkForAllFiles(root, root, ignoreRules, files);

    // Attached roots ride along under their //<name>/ pseudo-prefix so the
    // mention dropdown + workspace tree can surface them; read_file resolves
    // the prefix through resolveReadPath.
    for (const extRoot of this.attachedRoots) {
      const name = path.basename(extRoot);
      const extRules = await loadIgnoreRules(extRoot);
      const extFiles: FlatFileEntry[] = [];
      await this.walkForAllFiles(extRoot, extRoot, extRules, extFiles);
      for (const f of extFiles) {
        files.push({ name: f.name, path: `//${name}/${f.path}` });
      }
    }

    this.allFilesCache = { files, ts: now, root };
    return files;
  }

  private async walkForAllFiles(
    dir: string,
    root: string,
    parentRules: GitignoreRules,
    out: FlatFileEntry[]
  ): Promise<void> {
    // Merge any nested .gitignore / .vellumignore in this dir.
    const rules = dir === root ? parentRules : await mergeIgnoreRules(dir, parentRules);

    let children: string[];
    try {
      children = await fs.readdir(dir);
    } catch {
      return;
    }

    for (const name of children) {
      // Always skip .git and node_modules regardless of gitignore — a repo
      // with no .gitignore still must not hand the model its dependencies.
      if (name === '.git' || name === 'node_modules') continue;

      const fullPath = path.join(dir, name);
      const relPath = path.relative(root, fullPath).replace(/\\/g, '/');

      // The project brain is not a document in the workspace; it is the
      // agent's own memory, and it reaches the model through the prompt.
      // Leaving it in this walk put it in `search_files` — so a search for
      // `resolvePath` returned a CLAIM ABOUT resolvePath sitting in
      // `.vellum/brain/seams.md`, next to the code that defines it. Measured
      // 2026-09-15: the same task cost 2, 7 and 6 tool calls across three runs
      // with a brain present and 3, 2, 1 without, and the median input went up
      // 49%. A memory that competes with the code it describes is worse than
      // no memory. `list_files` never saw it (collectEntries skips dotfiles);
      // this walk is the one that did, and it feeds search, the file map and
      // the fuzzy name match.
      if (relPath === BRAIN_DIR_REL) continue;

      if (isGitignored(relPath, name, rules)) continue;

      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        await this.walkForAllFiles(fullPath, root, rules, out);
      } else if (!isBinaryExtension(path.extname(name).toLowerCase())) {
        out.push({ name, path: relPath });
      }
    }
  }

  private async collectEntries(
    dir: string,
    out: FileEntry[],
    recursive: boolean,
    limit: number
  ): Promise<void> {
    if (out.length >= limit) return;
    let children: string[];
    try {
      children = await fs.readdir(dir);
    } catch {
      return;
    }
    for (const name of children) {
      if (out.length >= limit) break;
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const fullPath = path.join(dir, name);
      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        continue;
      }
      out.push({ name, path: fullPath, isDirectory: stat.isDirectory() });
      if (recursive && stat.isDirectory()) {
        await this.collectEntries(fullPath, out, recursive, limit);
      }
    }
  }

  async readFile(relPath: string): Promise<string> {
    const absPath = this.resolvePath(relPath);
    return fs.readFile(absPath, 'utf-8');
  }

  /**
   * The default working folder — where the agent builds when the user has not
   * opened a project.
   *
   * It used to be a directory inside userData: the file was written, but the
   * user could not find it, the terminal ran somewhere else entirely (so
   * `python snake_game.py` failed on a file that existed), and the editor
   * could not open it. A visible folder in the user's home fixes all three,
   * because it can be ADOPTED as the workspace — the same way a coding agent
   * always has a working directory.
   */
  scratchRoot(): string {
    return path.join(app.getPath('home'), 'VellumCode');
  }

  /**
   * One sandbox per session. A chat started with no project used to adopt
   * the SHARED default folder, so the second such chat found the first one's
   * files and the user could not tell which chat had made what. Each
   * project-less chat now gets `~/VellumCode/sessions/<id>`; the folder is
   * created on the first tool that needs a root, not on chat creation, so an
   * abandoned "New Agent" leaves nothing behind.
   */
  sessionRoot(chatId: string): string {
    return path.join(this.scratchRoot(), 'sessions', chatId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12));
  }

  /**
   * True for the default folder itself and for a session sandbox under it —
   * never for a repository that happens to live in the same place.
   *
   * This used to claim EVERYTHING under `~/VellumCode`, and `defaultCloneDir`
   * is `~/VellumCode/repos`: cloning a repository from GitHub therefore
   * produced a folder the project store refused to register (Projects.Create
   * returns null for a sandbox), so the clone succeeded, the workspace opened,
   * and the repo never appeared in the sidebar — and `pruneScratchProjects`
   * would have deleted it on the next boot if it ever had (user report
   * 2026-09-15, with a screenshot of the Clone from GitHub button).
   *
   * What must never be a project is a SESSION SANDBOX. `repos/` is the
   * opposite: it is where repositories the user chose are put.
   */
  isScratchPath(absPath: string | null): boolean {
    if (!absPath) return false;
    const base = this.scratchRoot();
    if (absPath === base) return true;
    const sessions = path.join(base, 'sessions');
    return absPath === sessions || absPath.startsWith(sessions + path.sep);
  }

  /**
   * Make the default working folder the bound workspace, creating it if
   * needed. Called the first time an agent writes with no project open, so
   * everything downstream — terminal cwd, the editor, git, the file tree —
   * agrees on where the work is.
   */
  async adoptScratchRoot(chatId?: string): Promise<string> {
    const root = chatId ? this.sessionRoot(chatId) : this.scratchRoot();
    await fs.mkdir(root, { recursive: true });
    // Make it a repository. Everything Vellum offers about CHANGE — the diff
    // review, commits, the changed-files chip — is built on git, so a working
    // folder without one is a second-class project where half the app reports
    // errors instead of results. Best-effort: no git on PATH is not fatal.
    try {
      await fs.access(path.join(root, '.git'));
    } catch {
      await new Promise<void>((resolve) => {
        const child = spawn('git', ['init'], { cwd: root, stdio: 'ignore', shell: false });
        child.on('error', () => resolve());
        child.on('close', () => resolve());
      });
    }
    if (this.currentRoot !== root) this.setRoot(root);
    return root;
  }

  /**
   * Resolve a write target and say WHICH scope it falls in, instead of
   * throwing for everything outside the root. Callers decide what an
   * out-of-root write requires (it needs explicit approval); forbidden
   * locations still throw.
   */
  resolveWriteTarget(relOrAbs: string): WriteTarget {
    return classifyWriteTarget(relOrAbs, this.currentRoot, this.scratchRoot(), os.homedir());
  }

  private writeListeners = new Set<(absPath: string) => void>();

  /**
   * Called with the absolute path of every file written inside the root —
   * `writeFile` and an in-root `writeResolved`, which between them are every
   * write the agent's tools make. The index is the listener: it follows the
   * agent's edits instead of waiting for the next full walk.
   */
  onFileWritten(listener: (absPath: string) => void): () => void {
    this.writeListeners.add(listener);
    return () => this.writeListeners.delete(listener);
  }

  private noteWritten(absPath: string): void {
    for (const listener of this.writeListeners) {
      try {
        listener(absPath);
      } catch (err) {
        logger.warn('[workspace] a write listener threw:', err);
      }
    }
  }

  async writeFile(relPath: string, content: string): Promise<void> {
    const absPath = this.resolvePath(relPath);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    // Creating a NEW file changes the workspace file list; an overwrite doesn't.
    // The other FS mutators (createFile/rename/delete/copy) invalidate the
    // getAllFiles cache, but writeFile — the path the agent's write_to_file
    // takes — did not, so an agent-created file stayed invisible to getAllFiles
    // until the cache expired: snapshots captured an incomplete manifest (the new file
    // couldn't be restored, and a rewind left it as an orphan), and @-mentions /
    // the index missed it too. Detect "new" against the cache (a missing/empty
    // cache or a path-shape mismatch falls to the safe side — invalidate) and
    // skip the walk only for a genuine overwrite.
    const isNew = !this.allFilesCache?.files.some((f) => f.path === relPath);
    await fs.writeFile(absPath, content, 'utf-8');
    if (isNew) this.invalidateAllFilesCache();
    this.noteWritten(absPath);
  }

  /**
   * Write to an already-classified absolute target. Used for scratch and
   * approved out-of-root writes, which by definition can't go through
   * resolvePath's in-root guard.
   */
  async writeResolved(target: WriteTarget, content: string): Promise<void> {
    await fs.mkdir(path.dirname(target.abs), { recursive: true });
    await fs.writeFile(target.abs, content, 'utf-8');
    if (target.scope === 'inside') {
      this.invalidateAllFilesCache();
      this.noteWritten(target.abs);
    }
  }

  // ── UI-driven FS ops (context menu / drag-drop) ───────────────────────────

  async createFile(relPath: string): Promise<void> {
    const absPath = this.resolvePath(relPath);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    // Only create if it doesn't exist — don't clobber.
    await fs.writeFile(absPath, '', { flag: 'wx' });
    this.invalidateAllFilesCache();
  }

  async createDirectory(relPath: string): Promise<void> {
    const absPath = this.resolvePath(relPath);
    await fs.mkdir(absPath, { recursive: true });
    this.invalidateAllFilesCache();
  }

  async rename(srcRel: string, dstRel: string): Promise<void> {
    const src = this.resolvePath(srcRel);
    const dst = this.resolvePath(dstRel);
    await fs.mkdir(path.dirname(dst), { recursive: true });
    await fs.rename(src, dst);
    this.invalidateAllFilesCache();
  }

  async delete(relPath: string): Promise<void> {
    const absPath = this.resolvePath(relPath);
    await fs.rm(absPath, { recursive: true, force: true });
    this.invalidateAllFilesCache();
  }

  async copy(srcRel: string, dstRel: string): Promise<void> {
    const src = this.resolvePath(srcRel);
    const dst = this.resolvePath(dstRel);
    await fs.mkdir(path.dirname(dst), { recursive: true });
    const stat = await fs.stat(src);
    if (stat.isDirectory()) {
      await this.copyDirectory(src, dst);
    } else {
      await fs.copyFile(src, dst);
    }
    this.invalidateAllFilesCache();
  }

  private async copyDirectory(src: string, dst: string): Promise<void> {
    await fs.mkdir(dst, { recursive: true });
    const entries = await fs.readdir(src, { withFileTypes: true });
    for (const e of entries) {
      const s = path.join(src, e.name);
      const d = path.join(dst, e.name);
      if (e.isDirectory()) {
        await this.copyDirectory(s, d);
      } else {
        await fs.copyFile(s, d);
      }
    }
  }

  /**
   * Search, reporting what it could not cover. Both caps below are real —
   * a workspace search must not read an unbounded number of files — but a cap
   * the caller never hears about is worse than a smaller one it does: the
   * agent reads 200 matches, concludes that is every call site, and refactors
   * against a number that was never true.
   */
  async searchFilesDetailed(opts: SearchOpts): Promise<SearchOutcome> {
    const {
      pattern,
      regex = false,
      caseSensitive = false,
      wholeWord = false,
      include,
      exclude,
      maxMatches = DEFAULT_MAX_MATCHES
    } = opts;

    const empty: SearchOutcome = {
      matches: [], hitMatchCap: false, filesSkipped: 0, filesEligible: 0
    };
    if (!pattern) return empty;

    const root = this.currentRoot;
    if (!root) throw new Error('No workspace folder open.');

    // Build the RegExp from the pattern.
    let reSource = regex ? pattern : escapeRegex(pattern);
    if (wholeWord) reSource = `\\b${reSource}\\b`;
    let re: RegExp;
    try {
      re = new RegExp(reSource, caseSensitive ? 'g' : 'gi');
    } catch (err) {
      // The message matters: this is the one search failure the caller can
      // actually fix, and "Invalid pattern" alone does not say what broke.
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid regular expression /${pattern}/: ${detail}`);
    }

    // Use getAllFiles which respects gitignore and binary extensions.
    const allFiles = await this.getAllFiles();

    // Apply include/exclude glob filters.
    const filtered = allFiles.filter((e) => {
      const rel = e.path;
      if (exclude && exclude.some((g) => globMatches(rel, g))) return false;
      if (include && include.length > 0) return include.some((g) => globMatches(rel, g));
      return true;
    });

    const scannable = filtered.slice(0, MAX_FILES_SCANNED);
    const matches: SearchMatch[] = [];
    let hitMatchCap = false;
    let scanned = 0;

    outer:
    for (const entry of scannable) {
      if (matches.length >= maxMatches) { hitMatchCap = true; break; }
      scanned++;
      let fileContent: string;
      try {
        fileContent = await fs.readFile(path.join(root, entry.path), 'utf-8');
      } catch {
        continue;
      }
      const lines = fileContent.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (matches.length >= maxMatches) { hitMatchCap = true; break outer; }
        re.lastIndex = 0;
        const m = re.exec(lines[i] ?? '');
        if (m) {
          matches.push({
            path: entry.path,
            line: i + 1,
            col: m.index + 1,
            preview: lines[i] ?? '',
            before: i > 0 ? [lines[i - 1] ?? ''] : [],
            after: i < lines.length - 1 ? [lines[i + 1] ?? ''] : []
          });
        }
      }
    }

    // Files the file cap excluded outright, plus the ones the match cap cut
    // the scan short of — both are unsearched, and the caller cares about the
    // total, not which cap was responsible.
    const filesSkipped = filtered.length - scanned;

    return { matches, hitMatchCap, filesSkipped, filesEligible: filtered.length };
  }

  async searchFiles(opts: SearchOpts): Promise<SearchMatch[]> {
    return (await this.searchFilesDetailed(opts)).matches;
  }
}

/**
 * Glob match that means what the caller meant by a leading globstar.
 *
 * minimatch reads a leading globstar as "at least one directory, then the
 * rest", so a root-level `index.ts` does not match the recursive-TypeScript
 * pattern — which is the example in search_files' own schema, and what the
 * model writes. The result was a filtered search that silently skipped the top
 * of the repo. Retrying without the leading globstar covers the depth-zero
 * case the caller assumed was included.
 */
function globMatches(rel: string, pattern: string): boolean {
  if (minimatch(rel, pattern)) return true;
  const stripped = pattern.replace(/^\*\*\//, '');
  return stripped !== pattern && minimatch(rel, stripped);
}

/** Entries one directory listing returns before it is cut short. */
const DEFAULT_LIST_LIMIT = 200;

/** Span of a leftmost subsequence match, or null when the characters do not
 *  appear in order. */
function subsequenceSpan(haystack: string, needle: string): number | null {
  let i = 0;
  let first = -1;
  let last = -1;
  for (let h = 0; h < haystack.length && i < needle.length; h++) {
    if (haystack[h] === needle[i]) {
      if (first === -1) first = h;
      last = h;
      i++;
    }
  }
  if (i < needle.length) return null;
  return first === -1 ? 0 : last - first;
}

/** Penalty for a match that had to reach into the directories. */
const PATH_MATCH_PENALTY = 100;

/**
 * Score a subsequence match, lower is better; null when `needle` does not
 * appear in order at all.
 *
 * The score is the span the match occupies — "cmp" landing inside "compactor"
 * beats the same letters scattered across a long path.
 *
 * The basename is tried FIRST and on its own, not detected after the fact.
 * A leftmost scan of the full path takes the earliest characters it can, so
 * "compactor" against `src/other/compactor.ts` starts at the `c` in `src` and
 * looks like a directory match even though the basename matches perfectly. A
 * model searching by name means the file, not the folders it sits in.
 */
export function subsequenceScore(haystack: string, needle: string): number | null {
  if (!needle) return 0;
  const slash = haystack.lastIndexOf('/');
  const basename = slash === -1 ? haystack : haystack.slice(slash + 1);

  const inBasename = subsequenceSpan(basename, needle);
  if (inBasename !== null) return inBasename;

  const inPath = subsequenceSpan(haystack, needle);
  return inPath === null ? null : inPath + PATH_MATCH_PENALTY;
}

/** Default match ceiling for one search. */
const DEFAULT_MAX_MATCHES = 200;
/**
 * Ceiling on files opened for one search. Every file is read whole, so this
 * bounds the worst case: a pattern that matches nothing in a large repo.
 */
const MAX_FILES_SCANNED = 5000;

/** The generated brain, relative to the workspace root, POSIX-separated.
 *  Hidden from `getAllFiles` — see the note in walkForAllFiles. */
const BRAIN_DIR_REL = '.vellum/brain';

// ── Ignore helpers (.gitignore + .vellumignore) ──────────────────────────────

interface GitignoreRules {
  patterns: Array<{ regex: RegExp; negated: boolean }>;
}

const IGNORE_FILES = ['.gitignore', '.vellumignore'] as const;

async function loadIgnoreRules(dir: string): Promise<GitignoreRules> {
  const patterns: GitignoreRules['patterns'] = [];
  for (const name of IGNORE_FILES) {
    try {
      const raw = await fs.readFile(path.join(dir, name), 'utf-8');
      patterns.push(...parseGitignore(raw).patterns);
    } catch {
      // Missing file — skip.
    }
  }
  return { patterns };
}

async function mergeIgnoreRules(dir: string, parent: GitignoreRules): Promise<GitignoreRules> {
  const nested = await loadIgnoreRules(dir);
  return { patterns: [...parent.patterns, ...nested.patterns] };
}

function parseGitignore(raw: string): GitignoreRules {
  const patterns: Array<{ regex: RegExp; negated: boolean }> = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pat = negated ? line.slice(1) : line;
    try {
      patterns.push({ regex: gitignorePatternToRegex(pat), negated });
    } catch {
      // Invalid pattern — skip.
    }
  }
  return { patterns };
}

/**
 * A gitignore pattern as a regex over the repo-relative path.
 *
 * Measured 2026-09-02: `node_modules/` and `dist/` — the trailing-slash
 * form, which is how nearly every .gitignore writes a directory — did not
 * match. The slash was kept in the regex, which then demanded a SECOND slash
 * or the end of string after it, and the path being tested was
 * `node_modules` with no slash at all. So both trees were walked in full, the
 * file map and every search were dominated by them, and the model answered
 * "inspect the project" by reading node_modules/zod. A trailing slash means
 * "directory"; it is stripped here and the directory matches like a name.
 * A leading slash anchors to the root. Everything else is as git defines
 * it: a pattern with no inner slash matches any segment.
 */
export function gitignorePatternToRegex(pat: string): RegExp {
  let p = pat.endsWith('/') ? pat.slice(0, -1) : pat;
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  // Escape regex special chars except * ? and /
  let s = p
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    // `*` is not escaped above, so it is matched bare here. The old form
    // looked for a backslash-star that never existed, so every `*` stayed a
    // raw quantifier in the regex and `*.log` matched by accident.
    .replace(/\*/g, '__STAR__')
    .replace(/\?/g, '[^/]');

  if (s.includes('__STAR____STAR__')) {
    s = s.replace(/__STAR____STAR__\//g, '(?:.+/)?').replace(/__STAR____STAR__/g, '.+');
  }
  s = s.replace(/__STAR__/g, '[^/]*');

  // No inner slash and not anchored: any path segment. Otherwise: from root.
  if (!anchored && !p.includes('/')) {
    return new RegExp(`(?:^|/)${s}(?:/|$)`);
  }
  return new RegExp(`^${s}(?:/|$)`);
}

export function isGitignored(relPath: string, name: string, rules: GitignoreRules): boolean {
  void name;
  let ignored = false;
  for (const { regex, negated } of rules.patterns) {
    // Every regex is written over the relative path; segment patterns carry
    // their own (^|/) so they match the basename wherever it sits.
    if (regex.test(relPath)) ignored = !negated;
  }
  return ignored;
}

// ── Binary extension set ─────────────────────────────────────────────────────

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.svg',
  '.pdf', '.zip', '.gz', '.tar', '.7z', '.rar', '.br',
  '.exe', '.dll', '.so', '.dylib', '.node', '.bin',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.mp3', '.mp4', '.wav', '.avi', '.mov', '.mkv', '.flac', '.ogg',
  '.lock',
]);

function isBinaryExtension(ext: string): boolean {
  return BINARY_EXTENSIONS.has(ext);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Minimal glob matcher — supports ** and * only. */
function minimatch(filePath: string, pattern: string): boolean {
  // Convert glob to regex: ** matches any path segment(s), * matches filename chars.
  const escaped = pattern
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*/g, '<<<ANY>>>')
    .replace(/\*/g, '[^/]*')
    .replace(/<<<ANY>>>/g, '.*');
  try {
    return new RegExp(`^${escaped}$`).test(filePath.replace(/\\/g, '/'));
  } catch {
    return true;
  }
}
