/**
 * SkillLoader — reads SKILL.md files with YAML frontmatter from three
 * sources (built-in, user, workspace), watches for changes, and resolves
 * skills into final prompt strings via argument substitution + dynamic
 * command injection.
 *
 * Storage layout:
 *   Built-in : resources/skills/<name>/SKILL.md   (see builtInSkillsDir)
 *   User     : ${userData}/skills/<name>/SKILL.md
 *   Workspace: ${workspaceRoot}/.vellum/skills/<name>/SKILL.md
 */

import * as fs from 'node:fs/promises';
import { cjsDirname } from '../core/module-dir';
import { guardWatcher } from '../core/watch-guard';
import * as nodefs from 'node:fs';
import * as path from 'node:path';
import * as child_process from 'node:child_process';
import { app, BrowserWindow } from 'electron';
import * as yaml from 'js-yaml';
import chokidar, { type FSWatcher } from 'chokidar';
import { IPC } from '@shared/ipc-channels';
import { isWorkspaceTrusted } from '../core/workspace-trust';
import { trustNotice, INERT_BLOCK } from './trust-notice';
import type {
  SkillEntry,
  SkillFrontmatter,
  SkillArgumentDef,
  SkillCheck,
  SkillToolDef,
} from '@shared/types';

// Re-export so callers that imported from this module still work.
export type { SkillEntry, SkillFrontmatter, SkillArgumentDef, SkillCheck, SkillToolDef };

// ---------------------------------------------------------------------------
// Raw frontmatter shape for parsing (all unknown before validation)
// ---------------------------------------------------------------------------

interface RawFrontmatter {
  name?: unknown;
  description?: unknown;
  paths?: unknown;
  'disable-model-invocation'?: unknown;
  'allowed-tools'?: unknown;
  context?: unknown;
  model?: unknown;
  effort?: unknown;
  arguments?: unknown;
  checks?: unknown;
  tools?: unknown;
  steps?: unknown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Where the skills that ship with the app live.
 *
 * They were looked for in `<__dirname>/built-in`, a directory that exists in
 * neither a dev run (`out/main`) nor a packaged one (inside the asar) — so the
 * seven skills in `resources/skills`, which electron-builder has been copying
 * into the installer all along, were shipped and never loaded. Every other
 * bundled resource in this app is found the same way: the resources directory
 * when packaged, the repo when not.
 */
export function builtInSkillsDir(): string {
  // An explicit answer wins: the CLI knows where it was installed and says so,
  // which is the only way a headless run from someone else's directory can
  // find the skills that ship with the app.
  const declared = process.env['VELLUM_SKILLS_DIR'];
  if (declared && nodefs.existsSync(declared)) return declared;
  if (app.isPackaged) return path.join(process.resourcesPath, 'skills');
  // Unpackaged, the repo is the source — but `process.cwd()` is the folder the
  // USER is working in, not the repo. Every eval runs the agent in a scratch
  // copy of the fixture, so the built-in skills were invisible to the one
  // harness that exists to measure them (found 2026-09-14 adding the skill
  // tasks). Walk up from this module first and fall back to cwd.
  const fromModule = resourcesFromModule();
  if (fromModule) return fromModule;
  return path.join(process.cwd(), 'resources', 'skills');
}

/** `<repo>/resources/skills` found by walking up from this module's own file. */
function resourcesFromModule(): string | null {
  // `__dirname` exists in the bundled main process (CJS) and not under the
  // CLI's ESM type-stripping; the CLI sets VELLUM_SKILLS_DIR instead. The
  // `typeof` guard lives in `core/module-dir` now — it was a direct `eval`
  // here, which esbuild cannot see through and warns about on every build.
  const start = cjsDirname();
  if (!start) return null;
  let dir = start;
  for (let i = 0; i < 6; i += 1) {
    const candidate = path.join(dir, 'resources', 'skills');
    if (nodefs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function toStr(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function toStringArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((v): v is string => typeof v === 'string');
  if (typeof val === 'string') return [val];
  return [];
}

function toArgDefs(val: unknown): SkillArgumentDef[] {
  if (!Array.isArray(val)) return [];
  const result: SkillArgumentDef[] = [];
  for (const item of val) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      if (typeof obj['name'] === 'string') {
        result.push({
          name: obj['name'],
          description: typeof obj['description'] === 'string' ? obj['description'] : undefined,
          default: typeof obj['default'] === 'string' ? obj['default'] : undefined
        });
      }
    }
  }
  return result;
}

function toChecks(val: unknown): SkillCheck[] {
  if (!Array.isArray(val)) return [];
  const out: SkillCheck[] = [];
  for (const item of val) {
    // A bare string is the common case: one command, run after the turn.
    if (typeof item === 'string' && item.trim()) {
      out.push({ run: item.trim() });
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const run = typeof obj['run'] === 'string' ? obj['run'].trim() : '';
    if (!run) continue;
    const when = obj['when'];
    out.push({
      run,
      ...(typeof obj['name'] === 'string' ? { name: obj['name'] } : {}),
      ...(when === 'load' || when === 'turn-end' || when === 'both' ? { when } : {}),
    });
  }
  return out;
}

function toSkillTools(val: unknown): SkillToolDef[] {
  if (!Array.isArray(val)) return [];
  const out: SkillToolDef[] = [];
  for (const item of val) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
    const description = typeof obj['description'] === 'string' ? obj['description'].trim() : '';
    const command = typeof obj['command'] === 'string' ? obj['command'].trim() : '';
    // A tool with no name, no description or nothing to run is not a tool.
    // Names follow the provider's own rule for a function name, so a skill
    // cannot smuggle a shape the API will reject onto every request.
    if (!name || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)) continue;
    if (!description || !command) continue;
    const schema = obj['input_schema'];
    out.push({
      name,
      description,
      command,
      ...(schema && typeof schema === 'object' && !Array.isArray(schema)
        ? { input_schema: schema as Record<string, unknown> }
        : {}),
      ...(typeof obj['timeoutMs'] === 'number' && obj['timeoutMs'] > 0
        ? { timeoutMs: obj['timeoutMs'] }
        : {}),
    });
  }
  return out;
}

/**
 * The procedure as a list a weak model can follow.
 *
 * Declared `steps:` wins. Otherwise the body's own numbered section headings
 * (`## 3. Prove it`) are the steps — they are already the author's list, and
 * a skill whose sections are numbered has said so.
 */
const NUMBERED_HEADING_RE = /^#{2,3}\s+(\d+)[.)]\s+(.+?)\s*$/gm;

export function extractSteps(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(NUMBERED_HEADING_RE)) {
    const title = (m[2] ?? '').replace(/[*`]/g, '').trim();
    if (title) out.push(title);
  }
  return out;
}

function parseFrontmatter(raw: string): { meta: RawFrontmatter; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw };

  let meta: RawFrontmatter = {};
  try {
    const parsed = yaml.load(match[1] ?? '');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      meta = parsed as RawFrontmatter;
    }
  } catch {
    // Malformed YAML — treat as no frontmatter.
  }

  return { meta, body: (match[2] ?? '').trimStart() };
}

function toFrontmatter(meta: RawFrontmatter, id: string): SkillFrontmatter {
  const effortRaw = meta.effort;
  const effort: SkillFrontmatter['effort'] =
    effortRaw === 'low' || effortRaw === 'medium' || effortRaw === 'high'
      ? effortRaw
      : undefined;

  return {
    name: toStr(meta.name, id),
    description: toStr(meta.description, ''),
    paths: toStringArray(meta.paths),
    'disable-model-invocation':
      typeof meta['disable-model-invocation'] === 'boolean'
        ? meta['disable-model-invocation']
        : undefined,
    'allowed-tools': toStringArray(meta['allowed-tools']),
    context: meta.context === 'fork' ? 'fork' : undefined,
    model: typeof meta.model === 'string' ? meta.model : undefined,
    effort,
    arguments: toArgDefs(meta.arguments),
    checks: toChecks(meta.checks),
    tools: toSkillTools(meta.tools),
    steps: toStringArray(meta.steps)
  };
}

/**
 * Run a shell command synchronously and return its stdout.
 * Returns empty string on error so command injection degrades gracefully.
 */
function execSync(cmd: string, cwd?: string): string {
  try {
    return child_process.execSync(cmd, {
      cwd: cwd ?? process.cwd(),
      encoding: 'utf-8',
      timeout: 15_000
    }).toString();
  } catch {
    return '';
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SkillSubstitutionContext {
  sessionId: string;
  skillDir: string;
  effort: string;
}

/**
 * Substitute $ARGUMENTS, $0..$N positional, named $args, and $VELLUM_* context
 * variables in a skill body.
 *
 * Named-arg matching is regex-escaped and trailing-boundaried so `$path` can't
 * corrupt `$pathExt` and a malformed arg name (e.g. `a.b`) can't act as a regex
 * wildcard. Every replacement uses a function callback so a value containing `$`
 * (e.g. `$5.00`) is inserted literally rather than interpreted as a `$&`/`$1`
 * replacement pattern.
 */
export function substituteVariables(
  body: string,
  argDefs: SkillArgumentDef[],
  args: Record<string, string>,
  ctx: SkillSubstitutionContext
): string {
  const positional: string[] = [];
  for (let i = 0; i < argDefs.length; i++) {
    const def = argDefs[i]!;
    positional.push(args[def.name] ?? args[String(i)] ?? def.default ?? '');
  }

  let out = body.replace(/\$ARGUMENTS/g, () => positional.join(' '));
  out = out.replace(/\$(\d+)/g, (_m, idx: string) => positional[Number(idx)] ?? '');

  for (const def of argDefs) {
    const val = args[def.name] ?? def.default ?? '';
    out = out.replace(new RegExp(`\\$${escapeRegExp(def.name)}(?![A-Za-z0-9_])`, 'g'), () => val);
  }

  out = out.replace(/\$VELLUM_SESSION_ID/g, () => ctx.sessionId);
  out = out.replace(/\$VELLUM_SKILL_DIR/g, () => ctx.skillDir);
  out = out.replace(/\$VELLUM_EFFORT/g, () => ctx.effort);
  return out;
}

// ---------------------------------------------------------------------------
// SkillLoader
// ---------------------------------------------------------------------------

export class SkillLoader {
  private skills: Map<string, SkillEntry> = new Map();
  private watchers: FSWatcher[] = [];
  private workspaceRoot: string | null = null;
  /** Extra scan directories — populated by PluginHost for plugin skill contributions. */
  private extraDirs: Set<string> = new Set();

  /** Session context values for variable substitution. */
  private sessionId: string = '';

  constructor(private mainWindow: BrowserWindow) {}

  /**
   * Register a plugin skills directory for inclusion in the next loadAll().
   * Synchronous — does NOT trigger a reload; use addExtraDir when you need
   * immediate reflection (e.g. after the initial boot sequence completes).
   * Idempotent.
   */
  registerPluginSkillsDir(absolutePath: string): void {
    this.extraDirs.add(absolutePath);
  }

  /**
   * Add an extra directory to scan for flat *.md skills.
   * Used by PluginHost to register plugin skill folders (<plugin>/skills/).
   * Each .md file in the directory becomes a skill; the skill id is the
   * filename stem (e.g. "example" from "example.md").
   * Triggers a reload so plugin skills appear immediately.
   * Idempotent — calling with the same path more than once is safe.
   */
  async addExtraDir(absolutePath: string): Promise<void> {
    if (this.extraDirs.has(absolutePath)) return;
    this.extraDirs.add(absolutePath);
    await this.loadAll();
    this.broadcastChanged();
  }

  /** Load flat *.md skill files from a directory (used for plugin skills). */
  private async loadSkillsFromFlatDir(dir: string): Promise<SkillEntry[]> {
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      return [];
    }

    const entries: SkillEntry[] = [];
    for (const name of files) {
      if (!name.endsWith('.md')) continue;
      const filePath = path.join(dir, name);
      let raw: string;
      try {
        raw = await fs.readFile(filePath, 'utf-8');
      } catch {
        continue;
      }
      const id = name.replace(/\.md$/i, '');
      const { meta, body } = parseFrontmatter(raw);
      const frontmatter = toFrontmatter(meta, id);
      entries.push({
        id,
        name: frontmatter.name,
        description: frontmatter.description,
        source: 'user',
        path: filePath,
        frontmatter,
        rawBody: body
      });
    }
    return entries;
  }

  setWorkspace(root: string | null): void {
    this.dispose();
    this.workspaceRoot = root;
  }

  setSessionId(id: string): void {
    this.sessionId = id;
  }

  async loadAll(): Promise<SkillEntry[]> {
    const extraLoads = [...this.extraDirs].map((dir) =>
      this.loadSkillsFromFlatDir(dir)
    );
    const [builtIn, user, workspace, ...extras] = await Promise.all([
      this.loadBuiltIn(),
      this.loadUser(),
      this.loadWorkspace(),
      ...extraLoads
    ]);

    // Workspace overrides user overrides built-in (same id).
    // Plugin skills (extras) load after built-in but before user so user can override them.
    this.skills.clear();
    for (const entry of [
      ...(builtIn ?? []),
      ...extras.flat(),
      ...(user ?? []),
      ...(workspace ?? [])
    ]) {
      this.skills.set(entry.id, entry);
    }

    return Array.from(this.skills.values());
  }

  /** Skills that ship with the app — `resources/skills`, seven of them. */
  private async loadBuiltIn(): Promise<SkillEntry[]> {
    return this.loadSkillsFromDir(builtInSkillsDir(), 'built-in');
  }

  /** ${userData}/skills/<name>/SKILL.md */
  private async loadUser(): Promise<SkillEntry[]> {
    const dir = path.join(app.getPath('userData'), 'skills');
    return this.loadSkillsFromDir(dir, 'user');
  }

  /** ${workspace}/.vellum/skills/<name>/SKILL.md */
  private async loadWorkspace(): Promise<SkillEntry[]> {
    if (!this.workspaceRoot) return [];
    const dir = path.join(this.workspaceRoot, '.vellum', 'skills');
    return this.loadSkillsFromDir(dir, 'workspace');
  }

  private async loadSkillsFromDir(
    dir: string,
    source: SkillEntry['source']
  ): Promise<SkillEntry[]> {
    let subdirs: string[];
    try {
      subdirs = await fs.readdir(dir);
    } catch {
      return [];
    }

    const entries: SkillEntry[] = [];
    for (const name of subdirs) {
      const skillPath = path.join(dir, name, 'SKILL.md');
      const entry = await this.loadSkillFile(skillPath, source);
      if (entry) entries.push(entry);
    }
    return entries;
  }

  private async loadSkillFile(
    filePath: string,
    source: SkillEntry['source']
  ): Promise<SkillEntry | null> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf-8');
    } catch {
      return null;
    }

    // id is the directory name containing SKILL.md
    const id = path.basename(path.dirname(filePath));
    const { meta, body } = parseFrontmatter(raw);
    const frontmatter = toFrontmatter(meta, id);

    return {
      id,
      name: frontmatter.name,
      description: frontmatter.description,
      source,
      path: filePath,
      frontmatter,
      rawBody: body
    };
  }

  /**
   * Resolve a skill into a final prompt string.
   * 1. Substitutes $ARGUMENTS, $0..$N, named args, and context vars.
   * 2. Runs dynamic !`...` single-line and ```!\n...\n``` multiline injection.
   */
  async resolve(skillId: string, args: Record<string, string>): Promise<string> {
    const skill = this.skills.get(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);

    let body = substituteVariables(skill.rawBody, skill.frontmatter.arguments ?? [], args, {
      sessionId: this.sessionId,
      skillDir: path.dirname(skill.path),
      effort: skill.frontmatter.effort ?? 'medium'
    });

    // TRUST GATE: a workspace-sourced skill's `!`-blocks are attacker-authored
    // (they ship in the opened repo's .vellum/skills). Executing them just
    // because the user ran an innocuous-looking slash command is RCE. For an
    // untrusted workspace, leave the blocks inert instead of running them.
    //
    // Inert is NOT the empty string, and it used to be. A body reading
    // `Current branch: !`git branch`` reached the model as `Current branch: `
    // — a refusal rendered as a command that printed nothing, which is a
    // statement about the repository rather than an absence of one. The two
    // other effects of the same gate are just as quiet: `toolDefsFor` returns
    // [] while the skill's own prose goes on naming its tools, and
    // `checksFor` returns [] while its protocol promises verification. One
    // line at the end says which of the three applied; `trust-notice.ts`
    // holds the wording.
    const execAllowed =
      skill.source !== 'workspace' || isWorkspaceTrusted(this.workspaceRoot);
    let inertBlocks = 0;
    const runDynamic = (code: string): string => {
      if (execAllowed) return execSync(code.trim(), this.workspaceRoot ?? undefined).trimEnd();
      inertBlocks++;
      return INERT_BLOCK;
    };

    // Dynamic command injection — multiline first (```!\n...\n```)
    // Matches: ```!\n<shell-script>\n``` (any content between)
    body = body.replace(/```!\r?\n([\s\S]*?)```/g, (_m, script: string) => runDynamic(script));

    // Single-line: !`<command>`
    body = body.replace(/!`([^`]+)`/g, (_m, cmd: string) => runDynamic(cmd));

    if (!execAllowed) {
      const notice = trustNotice(this.workspaceRoot, {
        blocks: inertBlocks,
        tools: skill.frontmatter.tools?.length ?? 0,
        checks: skill.frontmatter.checks?.length ?? 0
      });
      if (notice) body = `${body.trimEnd()}\n\n${notice}\n`;
    }

    return body;
  }

  /**
   * May this skill's shell commands run?
   *
   * Same gate as the body's `!`-blocks: a workspace skill ships inside the
   * opened repo, so its commands are attacker-authored until the user trusts
   * the folder. Built-in and user skills are the user's own.
   */
  canExecute(skillId: string): boolean {
    const skill = this.skills.get(skillId);
    if (!skill) return false;
    return skill.source !== 'workspace' || isWorkspaceTrusted(this.workspaceRoot);
  }

  /** Absolute directory holding the skill's SKILL.md. */
  dirOf(skillId: string): string | null {
    const skill = this.skills.get(skillId);
    return skill ? path.dirname(skill.path) : null;
  }

  /**
   * The skill's checks for one moment, with their paths already resolved.
   *
   * `$VELLUM_SKILL_DIR` becomes the skill's own directory and
   * `$VELLUM_TOUCHED_FILES` the files the caller passes — quoted, so a path
   * with a space is one argument. A check for an untrusted workspace skill
   * resolves to nothing: the gate is here so no caller can forget it.
   */
  checksFor(
    skillId: string,
    when: 'load' | 'turn-end',
    touchedFiles: readonly string[] = []
  ): Array<{ name: string; command: string }> {
    const skill = this.skills.get(skillId);
    if (!skill || !this.canExecute(skillId)) return [];
    const dir = path.dirname(skill.path);
    const files = touchedFiles.map((f) => `"${f}"`).join(' ');
    const out: Array<{ name: string; command: string }> = [];
    for (const check of skill.frontmatter.checks ?? []) {
      const fires = (check.when ?? 'turn-end') === when || check.when === 'both';
      if (!fires) continue;
      const command = check.run
        .replace(/\$VELLUM_SKILL_DIR/g, () => dir)
        .replace(/\$VELLUM_TOUCHED_FILES/g, () => files);
      // A turn-end check written against the touched files with none to show
      // has nothing to measure; running it on an empty list audits the whole
      // repo or errors, and neither is what the author asked for.
      if (check.run.includes('$VELLUM_TOUCHED_FILES') && files === '') continue;
      out.push({ name: check.name ?? command, command });
    }
    return out;
  }

  /** The skill's numbered procedure — declared, else read off its headings. */
  stepsFor(skillId: string): string[] {
    const skill = this.skills.get(skillId);
    if (!skill) return [];
    const declared = skill.frontmatter.steps ?? [];
    return declared.length > 0 ? declared : extractSteps(skill.rawBody);
  }

  /** The tool definitions this skill contributes to a session that loads it. */
  toolDefsFor(skillId: string): SkillToolDef[] {
    const skill = this.skills.get(skillId);
    if (!skill || !this.canExecute(skillId)) return [];
    return skill.frontmatter.tools ?? [];
  }

  /** Watch all skill directories; reload and broadcast Changed on any update. */
  watch(): void {
    this.dispose();

    const dirs = [
      builtInSkillsDir(),
      path.join(app.getPath('userData'), 'skills'),
      ...(this.workspaceRoot ? [path.join(this.workspaceRoot, '.vellum', 'skills')] : [])
    ];

    for (const dir of dirs) {
      if (!nodefs.existsSync(dir)) continue;

      const watcher = guardWatcher(
      chokidar.watch(dir, {
        ignoreInitial: true,
        persistent: false,
        depth: 1
      }),
      'skills directory'
    );

      watcher
        .on('add', () => this.reload())
        .on('change', () => this.reload())
        .on('unlink', () => this.reload());

      this.watchers.push(watcher);
    }
  }

  dispose(): void {
    for (const w of this.watchers) {
      w.close().catch(() => {});
    }
    this.watchers = [];
  }

  // Serialise reloads — avoids concurrent `loadAll` races on rapid changes.
  private reloading = false;
  private reloadPending = false;

  private reload(): void {
    if (this.reloading) {
      this.reloadPending = true;
      return;
    }
    this.reloading = true;
    this.loadAll()
      .then(() => {
        this.broadcastChanged();
        this.reloading = false;
        if (this.reloadPending) {
          this.reloadPending = false;
          this.reload();
        }
      })
      .catch(() => {
        this.reloading = false;
      });
  }

  private broadcastChanged(): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Skills.Changed, this.list());
    }
  }

  list(): SkillEntry[] {
    return Array.from(this.skills.values());
  }

  get(id: string): SkillEntry | null {
    return this.skills.get(id) ?? null;
  }

  /** Persist a skill (user-level by default) and reload. */
  async save(
    id: string,
    frontmatter: Omit<SkillFrontmatter, 'name'> & { name: string },
    body: string
  ): Promise<void> {
    const dir = path.join(app.getPath('userData'), 'skills', id);
    await fs.mkdir(dir, { recursive: true });

    const fm: Record<string, unknown> = {
      name: frontmatter.name,
      description: frontmatter.description
    };
    if (frontmatter.paths && frontmatter.paths.length > 0) fm['paths'] = frontmatter.paths;
    if (frontmatter['disable-model-invocation'] != null)
      fm['disable-model-invocation'] = frontmatter['disable-model-invocation'];
    if (frontmatter['allowed-tools'] && frontmatter['allowed-tools'].length > 0)
      fm['allowed-tools'] = frontmatter['allowed-tools'];
    if (frontmatter.context) fm['context'] = frontmatter.context;
    if (frontmatter.model) fm['model'] = frontmatter.model;
    if (frontmatter.effort) fm['effort'] = frontmatter.effort;
    if (frontmatter.arguments && frontmatter.arguments.length > 0)
      fm['arguments'] = frontmatter.arguments;

    const content = `---\n${yaml.dump(fm).trimEnd()}\n---\n${body}`;
    await fs.writeFile(path.join(dir, 'SKILL.md'), content, 'utf-8');
    await this.loadAll();
    this.broadcastChanged();
  }

  async delete(id: string): Promise<void> {
    const userDir = path.join(app.getPath('userData'), 'skills', id);
    try {
      await fs.rm(userDir, { recursive: true, force: true });
    } catch {
      // Already gone — fine.
    }
    this.skills.delete(id);
    this.broadcastChanged();
  }
}
