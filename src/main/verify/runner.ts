/**
 * VerificationRunner — Phase 24A
 *
 * Runs typecheck / lint / tests (and optional custom commands) sequentially
 * before a diff is applied. Each stage result is broadcast to the renderer via
 * IPC.Verify.StageUpdate so the UI can reflect live progress.
 *
 * Config is persisted to `${userData}/verify-config.json`.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TaskCheck, VerifyConfig, VerifyResult, VerifyStage, VerifyStageConfig } from '@shared/types';
import { applicableStages, missingDependencies, readApplicabilityFacts } from './applicability';
import type { WorkspaceService } from '../workspace/service';
import type { TerminalManager } from '../terminal/manager';
import { logger } from '../core/logger';
import { stripAnsi } from '../terminal/ansi';

const CONFIG_FILENAME = 'verify-config.json';

/** Hard ceiling per verify stage. Without it a hung `tsc`/test command runs
 *  forever (the stage never resolves); generous so a real full test suite
 *  isn't false-failed. */
export const VERIFY_STAGE_TIMEOUT_MS = 10 * 60 * 1000;

export const DEFAULT_COMMANDS: Record<VerifyStage, string> = {
  typecheck: 'npx tsc --noEmit --pretty false',
  lint: 'npx eslint --format json .',
  tests: 'npm test',
  custom: ''
};

const DEFAULT_CONFIG: VerifyConfig = {
  enabled: true,
  stages: [
    { stage: 'typecheck', enabled: true },
    { stage: 'lint', enabled: true },
    { stage: 'tests', enabled: true }
  ],
  blockOnFail: true,
  autoStages: ['typecheck']
};

/**
 * Try to parse an error count from stage output.
 * - typecheck: count lines that match `\(\d+,\d+\): error TS`
 * - lint: parse top-level JSON array and sum errorCount fields
 * - tests: parse "X passed, Y failed" or "X failed" patterns
 */
export function parseErrorCount(stage: VerifyStage, output: string): number | undefined {
  const clean = stripAnsi(output);
  if (stage === 'typecheck') {
    const matches = clean.match(/error TS\d+/g);
    return matches ? matches.length : undefined;
  }
  if (stage === 'lint') {
    try {
      // eslint output may be preceded by non-JSON lines; find the first `[`
      const jsonStart = clean.indexOf('[');
      if (jsonStart === -1) return undefined;
      const parsed = JSON.parse(clean.slice(jsonStart)) as Array<{ errorCount?: number }>;
      return parsed.reduce((sum, f) => sum + (f.errorCount ?? 0), 0);
    } catch {
      return undefined;
    }
  }
  if (stage === 'tests') {
    const failMatch = clean.match(/(\d+)\s+failed/i);
    return failMatch?.[1] != null ? parseInt(failMatch[1], 10) : undefined;
  }
  return undefined;
}

export class VerificationRunner {
  private config: VerifyConfig = { ...DEFAULT_CONFIG };
  private configPath: string;
  private abortController: AbortController | null = null;

  constructor(
    private readonly workspace: WorkspaceService,
    private readonly mainWindow: BrowserWindow,
    private readonly terminalManager: TerminalManager
  ) {
    this.configPath = path.join(app.getPath('userData'), CONFIG_FILENAME);
  }

  /** Load config from disk; falls back to DEFAULT_CONFIG if not found. */
  async loadConfig(): Promise<void> {
    try {
      const raw = await fs.readFile(this.configPath, 'utf-8');
      this.config = { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<VerifyConfig>) };
    } catch {
      // First run — use defaults, no error.
    }
  }

  setConfig(cfg: VerifyConfig): void {
    this.config = cfg;
    fs.writeFile(this.configPath, JSON.stringify(cfg, null, 2), 'utf-8').catch((err) =>
      logger.warn('[VerificationRunner] Failed to persist config:', err)
    );
  }

  getConfig(): VerifyConfig {
    return this.config;
  }

  /** Stages the agent runs at end-of-turn to catch its own regressions.
   *  Falls back to a typecheck-only default for configs saved before the
   *  field existed. Narrowed to stages that are also enabled in the main
   *  config so a globally-disabled stage can't run behind the user's back. */
  getAutoStages(): VerifyStage[] {
    const requested = this.config.autoStages ?? ['typecheck'];
    const enabled = new Set(this.config.stages.filter((s) => s.enabled).map((s) => s.stage));
    return requested.filter((s) => enabled.has(s));
  }

  cancel(): void {
    this.abortController?.abort();
  }

  /**
   * Run all enabled stages sequentially.
   * Broadcasts IPC.Verify.StageUpdate after each stage starts and completes.
   * Returns the full results array when done (or if cancelled).
   *
   * `opts.stages` narrows the run to a subset, still gated by per-stage
   * enablement. The diff-approval overlay uses it to run typecheck alone,
   * because a full test suite on every accepted edit would cost more than the
   * edit. (This used to name "the agent's end-of-turn auto-verify" as the
   * caller; that was removed on 2026-08-17 — the agent does not call this.)
   */
  async run(
    filePathContext?: string[],
    opts?: { stages?: VerifyStage[] }
  ): Promise<VerifyResult[]> {
    if (!this.config.enabled) {
      return [];
    }

    // Cancel any prior run.
    this.abortController?.abort();
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    const cwd = this.workspace.getRoot() ?? undefined;
    const results: VerifyResult[] = [];

    const stages = opts?.stages
      ? this.config.stages.filter((s) => opts.stages!.includes(s.stage))
      : this.config.stages;

    for (const stageCfg of stages) {
      if (signal.aborted) break;

      if (!stageCfg.enabled) {
        const skipped: VerifyResult = { stage: stageCfg.stage, status: 'skipped' };
        results.push(skipped);
        this.broadcast(skipped);
        continue;
      }

      // Broadcast "running" immediately.
      const running: VerifyResult = { stage: stageCfg.stage, status: 'running' };
      this.broadcast(running);

      const command = this.resolveCommand(stageCfg);
      if (!command) {
        const skipped: VerifyResult = { stage: stageCfg.stage, status: 'skipped' };
        results.push(skipped);
        this.broadcast(skipped);
        continue;
      }

      const startMs = Date.now();
      let result: VerifyResult;

      try {
        const { code, output } = await this.execWithAbort(command, cwd, signal);
        const durationMs = Date.now() - startMs;
        const clean = stripAnsi(output);
        const passed = code === 0;

        result = {
          stage: stageCfg.stage,
          status: passed ? 'pass' : 'fail',
          output: clean,
          durationMs,
          errorCount: passed ? 0 : parseErrorCount(stageCfg.stage, clean)
        };
      } catch (err) {
        if (signal.aborted) {
          result = { stage: stageCfg.stage, status: 'error', output: 'Cancelled.' };
        } else {
          result = {
            stage: stageCfg.stage,
            status: 'error',
            output: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - startMs
          };
        }
      }

      results.push(result);
      this.broadcast(result);

      // If blockOnFail and we just failed, skip remaining stages.
      if (this.config.blockOnFail && (result.status === 'fail' || result.status === 'error')) {
        // Mark remaining enabled stages as skipped.
        const remaining = this.config.stages.slice(this.config.stages.indexOf(stageCfg) + 1);
        for (const rest of remaining) {
          if (rest.enabled) {
            const skipped: VerifyResult = { stage: rest.stage, status: 'skipped' };
            results.push(skipped);
            this.broadcast(skipped);
          }
        }
        break;
      }
    }

    // Suppress unused parameter warning — filePathContext reserved for future
    // per-file targeted verification (e.g. running only affected test suites).
    void filePathContext;

    return results;
  }

  /**
   * The auto stages, run in ANOTHER folder (a fleet task's worktree), quietly.
   *
   * Its own abort controller and no broadcast: a task finishing must neither
   * cancel the user's own verify run nor paint the diff overlay's stage chips.
   * Same commands and the same applicability rule as the end-of-turn check,
   * so a task is judged exactly as a chat turn is. `touched` is what the task
   * changed; `testFiles` the targeted tests for it, when the tests stage is on.
   */
  async checkIn(cwd: string, touched: readonly string[], testFiles: readonly string[]): Promise<TaskCheck> {
    if (!this.config.enabled) return { status: 'skipped', reason: 'verification is turned off in settings', code: 'off' };
    const facts = await readApplicabilityFacts(cwd, touched);
    const stages = applicableStages(this.getAutoStages(), facts);
    if (stages.length === 0) return { status: 'skipped', reason: 'no check applies to what it changed', code: 'nothing-applies' };
    // A fresh worktree has no dependencies unless env.yaml installs them, and
    // `npx tsc` there fails on the missing package, not on the task's code.
    if (await missingDependencies(cwd)) {
      return { status: 'skipped', reason: 'its worktree has no node_modules — add an install step to .vellum/env.yaml setup', code: 'no-dependencies' };
    }
    const signal = new AbortController().signal;
    const ran: VerifyStage[] = [];
    for (const stage of stages) {
      let command: string | null;
      if (stage === 'tests') {
        command = testFiles.length > 0 ? await this.targetedTestCommand(cwd, testFiles) : null;
      } else {
        const cfg = this.config.stages.find((s) => s.stage === stage);
        command = cfg ? this.resolveCommand(cfg) || null : null;
      }
      if (!command) continue;
      try {
        const { code, output } = await this.execWithAbort(command, cwd, signal);
        if (code !== 0) {
          return { status: 'fail', stage, errorCount: parseErrorCount(stage, stripAnsi(output)) ?? null };
        }
        ran.push(stage);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return { status: 'skipped', reason: `${stage} could not run: ${detail}`, code: 'stage-error', stage, detail };
      }
    }
    return ran.length > 0 ? { status: 'pass', stages: ran } : { status: 'skipped', reason: 'no check applies to what it changed', code: 'nothing-applies' };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /** vitest or jest over exactly these files, or null when neither is the
   *  project's runner. */
  private async targetedTestCommand(cwd: string, testFiles: readonly string[]): Promise<string | null> {
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf-8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      const quoted = testFiles.map((t) => JSON.stringify(t)).join(' ');
      if (deps['vitest']) return `npx vitest run ${quoted}`;
      if (deps['jest']) return `npx jest ${quoted}`;
      return null;
    } catch {
      return null;
    }
  }

  private resolveCommand(stageCfg: VerifyStageConfig): string {
    if (stageCfg.command?.trim()) return stageCfg.command.trim();
    return DEFAULT_COMMANDS[stageCfg.stage] ?? '';
  }

  /**
   * Run ONLY the given test files (targeted end-of-turn verify). Detects the
   * workspace runner from package.json (vitest or jest); returns null when
   * neither is present, when the tests stage is globally disabled, or when
   * no workspace is open — callers treat null as "not applicable".
   */
  async runTargetedTests(testFiles: string[]): Promise<VerifyResult | null> {
    if (!this.config.enabled || testFiles.length === 0) return null;
    const stageEnabled = this.config.stages.some((s) => s.stage === 'tests' && s.enabled);
    if (!stageEnabled) return null;
    const cwd = this.workspace.getRoot();
    if (!cwd) return null;

    const runnerCmd = await this.targetedTestCommand(cwd, testFiles);
    if (!runnerCmd) return null;

    this.abortController?.abort();
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    const running: VerifyResult = { stage: 'tests', status: 'running' };
    this.broadcast(running);
    const startMs = Date.now();
    let result: VerifyResult;
    try {
      const { code, output } = await this.execWithAbort(runnerCmd, cwd, signal);
      const clean = stripAnsi(output);
      const passed = code === 0;
      result = {
        stage: 'tests',
        status: passed ? 'pass' : 'fail',
        output: clean,
        durationMs: Date.now() - startMs,
        errorCount: passed ? 0 : parseErrorCount('tests', clean),
      };
    } catch (err) {
      result = {
        stage: 'tests',
        status: 'error',
        output: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startMs,
      };
    }
    this.broadcast(result);
    return result;
  }

  private broadcast(result: VerifyResult): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Verify.StageUpdate, result);
    }
  }

  private execWithAbort(
    command: string,
    cwd: string | undefined,
    signal: AbortSignal
  ): Promise<{ id: string; code: number | null; output: string }> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }

      // Pass the signal AND a timeout into run() so a cancel actually KILLS the
      // underlying tsc/eslint/test process (tree-kill) instead of leaking it,
      // and a hung command can't run forever. The old call passed neither —
      // cancelling rejected the promise but left the process running.
      const runPromise = this.terminalManager.run(command, cwd, {
        signal,
        timeoutMs: VERIFY_STAGE_TIMEOUT_MS,
      });

      const onAbort = (): void => {
        // Reject the verify promise immediately for UI responsiveness; run()'s
        // own signal handling kills the spawned process tree.
        reject(new Error('Aborted'));
      };

      signal.addEventListener('abort', onAbort, { once: true });

      runPromise
        .then((res) => {
          signal.removeEventListener('abort', onAbort);
          if (!signal.aborted) resolve(res);
        })
        .catch((err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        });
    });
  }
}
