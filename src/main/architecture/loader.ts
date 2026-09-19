/**
 * ArchitectureLoader — reads `.vellum/architecture.yaml`, exposes a typed
 * ArchitectureConfig, watches for changes, and re-emits on the Architecture
 * IPC channel so the renderer's Settings → Architecture tab stays in sync.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { BrowserWindow } from 'electron';
import * as yaml from 'js-yaml';
import chokidar, { FSWatcher } from 'chokidar';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';

// ── Shared types re-exported for convenience ─────────────────────────────────

export type ArchRuleKind = 'layer' | 'naming' | 'forbidden-import' | 'required-import' | 'custom';

export interface LayerDef {
  name: string;
  /** Glob patterns (workspace-relative POSIX). */
  paths: string[];
  /** Names of layers this layer is allowed to import. If absent, unrestricted. */
  canCall?: string[];
}

export interface NamingDef {
  pattern: 'PascalCase' | 'camelCase' | 'kebab-case' | 'snake_case' | 'UPPER_SNAKE';
  /** Glob pattern for files to which this rule applies. */
  appliesTo: string;
  target: 'filename' | 'export' | 'class' | 'function';
}

export interface ForbiddenImportDef {
  /** Glob: source files. */
  source: string;
  /** Glob: imports that must NOT appear in source files. */
  forbidden: string;
}

export interface RequiredImportDef {
  /** Glob: source files. */
  source: string;
  /** Import specifier that must appear (exact string). */
  mustImport: string;
}

export interface ArchRule {
  id: string;
  kind: ArchRuleKind;
  description: string;
  layers?: LayerDef[];
  naming?: NamingDef;
  forbiddenImport?: ForbiddenImportDef;
  requiredImport?: RequiredImportDef;
  custom?: string;
  severity: 'error' | 'warning' | 'info';
}

export interface ArchitectureConfig {
  rules: ArchRule[];
}

const EMPTY_CONFIG: ArchitectureConfig = { rules: [] };

// ── ArchitectureLoader ────────────────────────────────────────────────────────

export class ArchitectureLoader {
  private config: ArchitectureConfig = EMPTY_CONFIG;
  private watcher: FSWatcher | null = null;
  private workspaceRoot: string | null = null;
  /**
   * Why the rules are not loaded, when that is the case.
   *
   * Four situations used to collapse into `EMPTY_CONFIG` with nothing to tell
   * them apart: no file, a file that is not YAML, a file whose top-level key
   * is not `rules`, and a genuinely empty rule set. The first is a project
   * that never had rules; the middle two are a project whose rules are ALL
   * SWITCHED OFF by a typo, with the agent writing on regardless — and the one
   * channel that could have said so broadcast the empty config to nobody.
   */
  private parseError: string | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  setWorkspace(root: string | null): void {
    this.dispose();
    this.workspaceRoot = root;
    this.config = EMPTY_CONFIG;
    this.parseError = null;

    if (!root) return;

    const configPath = this.configPath(root);
    this.loadFromDisk(configPath).catch(() => {});

    this.watcher = chokidar.watch(configPath, {
      ignoreInitial: true,
      persistent: false
    });

    this.watcher
      .on('add',    () => this.reload(configPath))
      .on('change', () => this.reload(configPath))
      .on('unlink', () => {
        this.config = EMPTY_CONFIG;
        this.parseError = null;
        this.broadcast();
      });
  }

  /** Why the rules are off, or null when they are simply not declared. */
  lastError(): string | null {
    return this.parseError;
  }

  async load(): Promise<ArchitectureConfig> {
    if (this.workspaceRoot) {
      await this.loadFromDisk(this.configPath(this.workspaceRoot));
    }
    return this.config;
  }

  async save(config: ArchitectureConfig): Promise<void> {
    if (!this.workspaceRoot) throw new Error('No workspace open.');

    const configPath = this.configPath(this.workspaceRoot);
    await fs.mkdir(path.dirname(configPath), { recursive: true });

    const raw = yaml.dump(
      { rules: config.rules },
      { lineWidth: 120, noRefs: true, quotingType: '"' }
    );
    await fs.writeFile(configPath, raw, 'utf-8');

    this.config = config;
    this.broadcast();
  }

  watch(): void {
    // Already watching when setWorkspace is called with a valid root.
    // Public for symmetry with other loaders.
  }

  dispose(): void {
    if (this.watcher) {
      this.watcher.close().catch(() => {});
      this.watcher = null;
    }
  }

  /** Internal — returns the current in-memory config without re-reading disk. */
  current(): ArchitectureConfig {
    return this.config;
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  private configPath(root: string): string {
    return path.join(root, '.vellum', 'architecture.yaml');
  }

  private async loadFromDisk(configPath: string): Promise<void> {
    let raw: string;
    try {
      raw = await fs.readFile(configPath, 'utf-8');
    } catch {
      // No file is not a fault: most projects declare no architecture rules.
      this.config = EMPTY_CONFIG;
      this.parseError = null;
      return;
    }

    try {
      const parsed = yaml.load(raw);
      if (parsed && typeof parsed === 'object' && 'rules' in parsed) {
        this.config = parsed as ArchitectureConfig;
        this.parseError = null;
      } else {
        this.config = EMPTY_CONFIG;
        this.parseError =
          `architecture.yaml declares no top-level \`rules:\` key, so no rule is in effect (${configPath}).`;
        logger.warn(`[architecture] ${this.parseError}`);
      }
    } catch (err) {
      this.config = EMPTY_CONFIG;
      this.parseError =
        `architecture.yaml could not be parsed, so no rule is in effect: ` +
        `${err instanceof Error ? err.message.split('\n')[0] : String(err)} (${configPath}).`;
      logger.warn(`[architecture] ${this.parseError}`);
    }
  }

  private async reload(configPath: string): Promise<void> {
    await this.loadFromDisk(configPath);
    this.broadcast();
  }

  private broadcast(): void {
    if (!this.mainWindow.isDestroyed()) {
      // The config alone cannot say whether an empty rule set is a project
      // without rules or a file that failed to parse, and that difference is
      // the whole reason to send anything.
      this.mainWindow.webContents.send(IPC.Architecture.Changed, {
        config: this.config,
        error: this.parseError
      });
    }
  }
}

