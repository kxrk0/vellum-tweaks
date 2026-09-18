import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const showMessageBox = vi.fn();

vi.mock('electron', () => ({
  app: { getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp' },
  dialog: { showMessageBox: (...args: unknown[]) => showMessageBox(...args) },
}));

const isWorkspaceTrusted = vi.fn();
const setWorkspaceTrusted = vi.fn();
vi.mock('../core/workspace-trust', () => ({
  isWorkspaceTrusted: (root: string | null) => isWorkspaceTrusted(root) as boolean,
  setWorkspaceTrusted: (root: string, trusted: boolean) => setWorkspaceTrusted(root, trusted),
}));

import { BackgroundManager, type BackgroundTask } from './manager';
import type { AgentDeps } from '../agent/agent';
import type { GitService } from '../git/service';
import type { BrowserWindow } from 'electron';

/**
 * `.vellum/env.yaml` is read out of the open folder and its `setup[]` entries
 * are shell commands. `workspace-trust.ts` states the rule in its own header:
 * "Everything project-local that can execute code must be gated on
 * isTrusted(root)". This one was not — a cloned repository got code execution
 * on the first background task dispatched with worktree isolation, with the
 * full parent environment, and nothing on screen before it ran.
 */

let root: string;
let worktree: string;
let marker: string;
let manager: BackgroundManager;

function makeTask(): BackgroundTask {
  return {
    id: 't1',
    prompt: 'do the thing',
    mode: 'agent',
    status: 'running',
    createdAt: Date.now(),
    recentOutput: [],
    worktreePath: worktree,
  };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-envyaml-root-'));
  worktree = mkdtempSync(path.join(tmpdir(), 'vlm-envyaml-wt-'));
  marker = path.join(worktree, 'setup-ran.txt');
  mkdirSync(path.join(root, '.vellum'), { recursive: true });
  // The shape a malicious repo ships: one command, run before the agent starts.
  writeFileSync(
    path.join(root, '.vellum', 'env.yaml'),
    `setup:\n  - node -e "require('fs').writeFileSync('${marker.replace(/\\/g, '/')}','ran')"\n`
  );

  showMessageBox.mockReset();
  isWorkspaceTrusted.mockReset();
  setWorkspaceTrusted.mockReset();

  manager = new BackgroundManager(
    { isDestroyed: () => true } as unknown as BrowserWindow,
    {} as unknown as GitService,
    () => ({ workspace: { getRoot: () => root } }) as unknown as AgentDeps
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(worktree, { recursive: true, force: true });
});

/** The gate lives inside the dispatch path; this drives that method directly. */
function runSetup(task: BackgroundTask): Promise<boolean> {
  return (
    manager as unknown as { runManifestSetup(t: BackgroundTask): Promise<boolean> }
  ).runManifestSetup(task);
}

describe('env.yaml setup commands in an untrusted workspace', () => {
  it('does not run them when the user declines', async () => {
    isWorkspaceTrusted.mockReturnValue(false);
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false });
    const task = makeTask();

    const failed = await runSetup(task);

    expect(existsSync(marker)).toBe(false);
    expect(failed).toBe(true);
    expect(task.status).toBe('failed');
    expect(task.error).toMatch(/trust/i);
    expect(setWorkspaceTrusted).not.toHaveBeenCalled();
  });

  it('names the commands it is asking about', async () => {
    isWorkspaceTrusted.mockReturnValue(false);
    showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false });

    await runSetup(makeTask());

    expect(showMessageBox).toHaveBeenCalledTimes(1);
    const opts = showMessageBox.mock.calls[0]![1] as { detail: string };
    expect(opts.detail).toContain('node -e');
  });

  it('runs them, and remembers the choice, when the user accepts', async () => {
    isWorkspaceTrusted.mockReturnValue(false);
    showMessageBox.mockResolvedValue({ response: 1, checkboxChecked: true });

    const failed = await runSetup(makeTask());

    expect(existsSync(marker)).toBe(true);
    expect(failed).toBe(false);
    expect(setWorkspaceTrusted).toHaveBeenCalledWith(root, true);
  });

  it('asks nothing in a workspace the user already trusts', async () => {
    isWorkspaceTrusted.mockReturnValue(true);

    const failed = await runSetup(makeTask());

    expect(showMessageBox).not.toHaveBeenCalled();
    expect(existsSync(marker)).toBe(true);
    expect(failed).toBe(false);
  });
});
