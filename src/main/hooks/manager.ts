import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as cp from 'node:child_process';
import * as crypto from 'node:crypto';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { guardPipes } from '../core/watch-guard';
import type {
  HookConfig,
  HookEvent,
  HookExecutionResult,
  HookHandler
} from '@shared/types';

export interface HookFirePayload {
  /** Stringly-typed; specific shape per event. Serialised as JSON to
   *  the command/http/prompt handler. */
  [key: string]: unknown;
}

/**
 * Map a `child_process.exec` callback error to a hook outcome.
 *
 * Contract: exit code 2 is the hook's explicit veto (block); a clean exit is
 * allow; anything else is an error. The subtlety is a process killed by the
 * timeout/a signal: exec reports `code === null` (no exit code), and the old
 * `Number(null) === 0` collapsed that to 'allow' — i.e. a hook that NEVER
 * returned a verdict (a PreToolUse gate that hung) read as if it had approved
 * the call. A killed/timed-out hook is now an error, not a silent allow.
 */
type ExecError = NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null };

export function hookOutcomeFromExit(
  err: ExecError | null
): 'block' | 'error' | 'allow' {
  if (!err) return 'allow';
  if (err.killed || err.signal) return 'error';
  const code = err.code;
  if (typeof code === 'number') {
    if (code === 2) return 'block';
    return code === 0 ? 'allow' : 'error';
  }
  // Spawn failure (code is a string like 'ENOENT') or otherwise unknown.
  return 'error';
}

export class HookManager {
  private hooks: HookConfig[] = [];
  private hooksFile: string;
  private workspaceRoot: string | null = null;

  constructor(private mainWindow: BrowserWindow) {
    this.hooksFile = path.join(app.getPath('userData'), 'hooks.json');
  }

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
  }

  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.hooksFile, 'utf-8');
      this.hooks = JSON.parse(raw) as HookConfig[];
    } catch {
      this.hooks = [];
    }
  }

  list(): HookConfig[] {
    return [...this.hooks];
  }

  get(id: string): HookConfig | null {
    return this.hooks.find((h) => h.id === id) ?? null;
  }

  async save(input: Omit<HookConfig, 'id'> & { id?: string }): Promise<HookConfig> {
    const id = input.id ?? `hk_${crypto.randomBytes(4).toString('hex')}`;
    const next: HookConfig = { ...input, id };
    const existingIdx = this.hooks.findIndex((h) => h.id === id);
    if (existingIdx >= 0) this.hooks[existingIdx] = next;
    else this.hooks.push(next);
    await this.persist();
    this.broadcastChanged();
    return next;
  }

  async delete(id: string): Promise<void> {
    this.hooks = this.hooks.filter((h) => h.id !== id);
    await this.persist();
    this.broadcastChanged();
  }

  /** Fire all matching hooks for an event. Returns the first BLOCK
   *  outcome if any (short-circuits subsequent hooks). */
  async fire(event: HookEvent, payload: HookFirePayload): Promise<HookExecutionResult | null> {
    const matched = this.hooks.filter(
      (h) => h.enabled && h.event === event && this.matches(h.matcher, payload)
    );
    for (const hook of matched) {
      const result = await this.execute(hook, payload);
      this.broadcastFired(hook, event, result);
      if (result.outcome === 'block' || result.outcome === 'error') {
        return result;
      }
    }
    return null;
  }

  async dryRun(id: string, payload: Record<string, unknown>): Promise<HookExecutionResult> {
    const hook = this.get(id);
    if (!hook) {
      return { hookId: id, outcome: 'error', reason: 'Not found', durationMs: 0 };
    }
    return this.execute(hook, payload);
  }

  private matches(matcher: string, payload: HookFirePayload): boolean {
    if (!matcher || matcher === '*') return true;
    // Try as regex first
    try {
      const re = new RegExp(matcher);
      // Match against payload's `name` (tool name) or `command` field if present
      const probe = String(payload['name'] ?? payload['command'] ?? '');
      if (re.test(probe)) return true;
    } catch {
      /* not a valid regex; fall through */
    }
    // Exact string match fallback
    return Object.values(payload).some((v) => String(v) === matcher);
  }

  private async execute(hook: HookConfig, payload: HookFirePayload): Promise<HookExecutionResult> {
    const start = Date.now();
    try {
      switch (hook.handler.type) {
        case 'command':
          return await this.runCommand(hook, payload, start);
        case 'http':
          return await this.runHttp(hook, payload, start);
        case 'prompt':
          return {
            hookId: hook.id,
            outcome: 'noop',
            reason: 'Prompt handler — Phase 8 wiring',
            durationMs: Date.now() - start
          };
        case 'mcp_tool':
          return {
            hookId: hook.id,
            outcome: 'noop',
            reason: 'MCP handler — Phase 11 wiring',
            durationMs: Date.now() - start
          };
      }
    } catch (err) {
      return {
        hookId: hook.id,
        outcome: 'error',
        reason: String(err),
        durationMs: Date.now() - start
      };
    }
  }

  private runCommand(
    hook: HookConfig,
    payload: HookFirePayload,
    start: number
  ): Promise<HookExecutionResult> {
    const h = hook.handler as Extract<HookHandler, { type: 'command' }>;
    const cwd = h.cwd ?? this.workspaceRoot ?? process.cwd();
    const timeout = h.timeoutMs ?? 10_000;
    return new Promise((resolve) => {
      const child = cp.exec(
        h.command,
        { cwd, env: { ...process.env, ...h.env }, timeout },
        (err, stdout, stderr) => {
          const e = err as ExecError | null;
          const outcome = hookOutcomeFromExit(e);
          if (outcome === 'block') {
            resolve({
              hookId: hook.id,
              outcome: 'block',
              reason: stderr || stdout || 'blocked',
              durationMs: Date.now() - start
            });
            return;
          }
          if (outcome === 'error') {
            const reason =
              e?.killed || e?.signal
                ? `Hook killed (${e.signal ?? 'timeout'}) before returning a verdict`
                : stderr || `exit ${e?.code ?? 'unknown'}`;
            resolve({
              hookId: hook.id,
              outcome: 'error',
              reason,
              durationMs: Date.now() - start
            });
            return;
          }
          resolve({ hookId: hook.id, outcome: 'allow', durationMs: Date.now() - start });
        }
      );
      // exec's callback owns the child's own error; its pipes are bare, and
      // a hook that exits before reading its payload breaks stdin under us.
      guardPipes(child, `hook ${hook.id}`);
      if (child.stdin?.writable) {
        child.stdin.write(JSON.stringify(payload) + '\n');
        child.stdin.end();
      }
    });
  }

  private async runHttp(
    hook: HookConfig,
    payload: HookFirePayload,
    start: number
  ): Promise<HookExecutionResult> {
    const h = hook.handler as Extract<HookHandler, { type: 'http' }>;
    try {
      const res = await fetch(h.url, {
        method: h.method ?? 'POST',
        headers: { 'content-type': 'application/json', ...(h.headers ?? {}) },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(h.timeoutMs ?? 10_000)
      });
      if (res.status === 423) {
        return {
          hookId: hook.id,
          outcome: 'block',
          reason: await res.text(),
          durationMs: Date.now() - start
        };
      }
      if (!res.ok) {
        return {
          hookId: hook.id,
          outcome: 'error',
          reason: `HTTP ${res.status}`,
          durationMs: Date.now() - start
        };
      }
      return { hookId: hook.id, outcome: 'allow', durationMs: Date.now() - start };
    } catch (err) {
      return { hookId: hook.id, outcome: 'error', reason: String(err), durationMs: Date.now() - start };
    }
  }

  private async persist(): Promise<void> {
    const tmp = `${this.hooksFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.hooks, null, 2), 'utf-8');
    await fs.rename(tmp, this.hooksFile);
  }

  private broadcastChanged(): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Hooks.Changed, this.hooks);
    }
  }

  private broadcastFired(
    hook: HookConfig,
    event: HookEvent,
    result: HookExecutionResult
  ): void {
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC.Hooks.Fired, {
        event,
        result,
        hookName: hook.name
      });
    }
  }
}
