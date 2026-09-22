/**
 * ArchitectureLoader — reads `.vellum/architecture.yaml`, exposes a typed
 * ArchitectureConfig, watches for changes, and re-emits on the Architecture
 * IPC channel so the renderer's Settings → Architecture tab stays in sync.
 */

import * as fs from 'node:fs/promises';
import { guardWatcher } from '../core/watch-guard';
import * as path from 'node:path';
import { BrowserWindow } from 'electron';
import * as yaml from 'js-yaml';
import chokidar, { FSWatcher } from 'chokidar';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';

// ── Shared types, re-exported ────────────────────────────────────────────────
//
// This block said "re-exported for convenience" and redefined all of them
// instead — a second `ArchRule`, a second `ArchitectureConfig`, and four
// support types under names the shared layer spells differently
// (`LayerDef` vs `ArchLayerDef`). They agreed, which is what makes a duplicate
// dangerous rather than harmless: the next edit to one side would have passed
// every check while the other kept crossing the IPC boundary.

export type {
  ArchRuleKind,
  ArchRule,
  ArchitectureConfig,
  ArchLayerDef,
  ArchLayerDef as LayerDef,
  ArchNamingDef as NamingDef,
  ArchForbiddenImportDef as ForbiddenImportDef,
  ArchRequiredImportDef as RequiredImportDef
} from '@shared/types';

import type { ArchitectureConfig } from '@shared/types';
import { ruleProblemSummary } from './rule-shape';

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

    this.watcher = guardWatcher(
      chokidar.watch(configPath, {
      ignoreInitial: true,
      persistent: false
    }),
      'architecture config'
    );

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
      // The SHAPE, not the presence of a key. `'rules' in parsed` accepts
      // `rules: oops`, which was then cast straight to ArchitectureConfig —
      // measured through `vellum doctor` on a real folder, the report read
      // `arch  4 rule(s) from .vellum/architecture.yaml`, which is the LENGTH
      // OF THE STRING, and `validateProposed` would have iterated its
      // characters. A mapping passes the same way. This file exists to keep a
      // typo from switching every rule off in silence, and that is precisely
      // what both of those did.
      const rules = (parsed as { rules?: unknown } | null | undefined)?.rules;
      if (parsed && typeof parsed === 'object' && Array.isArray(rules)) {
        // And each entry, because a typo in ONE is a typo in all of them:
        // measured, `kind: forbidden_import` made `validateProposed` throw
        // `v is not iterable`, which aborts the loop over every other rule
        // and lands in `file-ops.ts`'s catch as an empty list. Refusing the
        // file names the rule instead; `lastError()` reaches the desktop
        // through `WorkspaceSignalsListener` and a terminal through
        // `vellum doctor`.
        const ruleProblem = ruleProblemSummary(rules);
        if (ruleProblem) {
          this.config = EMPTY_CONFIG;
          this.parseError = `${ruleProblem} (${configPath})`;
          logger.warn(`[architecture] ${this.parseError}`);
          return;
        }
        this.config = parsed as ArchitectureConfig;
        this.parseError = null;
      } else {
        this.config = EMPTY_CONFIG;
        this.parseError =
          parsed && typeof parsed === 'object' && 'rules' in parsed
            ? `architecture.yaml's \`rules:\` is not a list, so no rule is in effect (${configPath}).`
            : `architecture.yaml declares no top-level \`rules:\` key, so no rule is in effect (${configPath}).`;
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

