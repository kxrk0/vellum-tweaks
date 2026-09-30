import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0' },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: class {},
  Notification: class {
    static isSupported(): boolean {
      return false;
    }
  },
}));
vi.mock('../../main/persistence/db', () => ({
  getDb: () => {
    throw new Error('no database in this test');
  },
}));

const { BackgroundManager } = await import('../../main/background/manager');
const { GitService } = await import('../../main/git/service');
const { WorkspaceService } = await import('../../main/workspace/service');
const { MODES } = await import('../../main/agent/modes');
const { createShellRunner } = await import('./shell-runner');
import type { Provider, StreamChunk } from '../../main/providers/types';

/**
 * A task's preview against a REAL process: the worktree's own `npm run dev`
 * through the CLI's shell runner, a node server that answers, and the server
 * gone once the task is set aside. The desktop's runner is a PTY and needs
 * Electron; this one is the same TerminalRunner contract without it.
 */

let parent: string;
let repo: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-preview-live-'));
  repo = path.join(parent, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Vellum Test');
  git(repo, 'config', 'user.email', 'test@vellum.invalid');
  git(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(
    path.join(repo, 'server.js'),
    "const http = require('http');\n" +
      "const s = http.createServer((q, r) => r.end('the task page'));\n" +
      "s.listen(0, '127.0.0.1', () => console.log(`  Local:   http://127.0.0.1:${s.address().port}/`));\n"
  );
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { dev: 'node server.js' } }));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'app');
});
afterEach(() => {
  try {
    git(repo, 'worktree', 'prune');
  } catch {
    /* the repository may already be gone */
  }
  fs.rmSync(parent, { recursive: true, force: true });
});

function doneAtOnce(): Provider {
  return {
    id: 'anthropic',
    displayName: 'Scripted',
    models: [],
    stream() {
      const chunks = [
        { type: 'message-start' },
        { type: 'text-delta', text: 'Nothing to change.' },
        { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } },
      ] as unknown as StreamChunk[];
      return {
        async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
          for (const c of chunks) yield c;
        },
      };
    },
  } as unknown as Provider;
}

describe('previewing a task with a real dev server', () => {
  it('starts the worktree’s own dev script, serves it, and stops it with the worktree', async () => {
    const runner = createShellRunner(repo);
    const workspace = new WorkspaceService();
    workspace.setRoot(repo);
    const mgr = new BackgroundManager(
      { isDestroyed: () => true, webContents: { send: vi.fn() } } as never,
      new GitService(),
      () =>
        ({
          provider: doneAtOnce(),
          apiKey: 'test',
          model: 'scripted',
          mode: MODES.agent,
          tools: [],
          workspace,
          mainWindow: null,
          diffQueue: { request: async () => ({ decision: 'apply' }) },
          terminal: runner,
        }) as never
    );
    try {
      const task = await mgr.dispatch({ prompt: 'Look at the page', isolateInWorktree: true });
      await mgr.whenDone(task.id);
      expect(mgr.list().find((t) => t.id === task.id)!.status).toBe('completed');
      const worktree = mgr.list().find((t) => t.id === task.id)!.worktreePath!;
      fs.mkdirSync(path.join(worktree, 'node_modules'));

      const preview = await mgr.previewTask(task.id);
      if (!preview.ok) throw new Error(`preview refused: ${preview.reason}`);
      const { url } = preview;
      // The terminal sniffer spells a loopback address as localhost.
      expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):\d+\/?$/);
      expect(await (await fetch(url, { signal: AbortSignal.timeout(5_000) })).text()).toBe('the task page');

      await mgr.discardTask(task.id);
      await vi.waitFor(
        async () => {
          await expect(fetch(url, { signal: AbortSignal.timeout(1_000) })).rejects.toThrow();
        },
        { timeout: 15_000 }
      );
    } finally {
      await runner.stopAllBackground();
    }
  }, 90_000);
});
