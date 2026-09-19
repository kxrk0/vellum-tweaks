import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IPC } from '@shared/ipc-channels';
import type { WatcherErrorEvent } from '@shared/types';

/**
 * The build watcher, and the wire it never had.
 *
 * `WatcherToast` is mounted in App.tsx, subscribes through the preload bridge,
 * and `host.ts` mirrors the method — four of the five layers were in place.
 * The fifth, the producer, was never constructed: `BuildWatcher` is the only
 * thing in the app that sends `IPC.Watcher.ErrorDetected`, and nothing in main
 * ever made one. A toast surface that cannot fire.
 *
 * Connecting it exposed the second half. The watcher is fed TERMINAL output,
 * and a terminal is a TTY, so the tools it watches choose their pretty format
 * and colour it. Measured on this repo:
 *
 *   tsc --pretty true   ESC[96mfile.tsESC[0m:ESC[93m1ESC[0m:ESC[93m19ESC[0m - ESC[91merrorESC[0m…
 *   tsc --pretty false  file.ts(1,19): error TS2552: Cannot find name 'x'.
 *   eslint (stylish)    the path on its own line, then "  2:17  warning  msg  rule"
 *
 * The patterns knew only the piped shapes and nothing stripped the escapes, so
 * the watcher's real input matched none of its three patterns.
 */

const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-watcher-'));

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'userData' ? USER_DATA : os.tmpdir()) },
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../setup/portable-git', () => ({ portableGitBashPath: () => '' }));

const { BuildWatcher } = await import('./build-watcher');
const { TerminalManager } = await import('../terminal/manager');

const ESC = String.fromCharCode(27);

/** A window that records what was sent to it. */
function recordingWindow(): {
  win: import('electron').BrowserWindow;
  events: WatcherErrorEvent[];
} {
  const events: WatcherErrorEvent[] = [];
  const win = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (channel === IPC.Watcher.ErrorDetected) events.push(payload as WatcherErrorEvent);
      },
    },
  } as unknown as import('electron').BrowserWindow;
  return { win, events };
}

describe('BuildWatcher — the shapes a terminal actually delivers', () => {
  it('reads a coloured tsc line, which is what a TTY gets', () => {
    const { win, events } = recordingWindow();
    const w = new BuildWatcher('s1', win);
    w.processChunk(
      `${ESC}[96msrc/foo.ts${ESC}[0m:${ESC}[93m10${ESC}[0m:${ESC}[93m5${ESC}[0m - ` +
        `${ESC}[91merror${ESC}[0m${ESC}[90m TS2304: ${ESC}[0mCannot find name 'x'.\r\n`
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.source).toBe('typescript');
    expect(events[0]?.location).toBe('src/foo.ts:10:5');
    expect(events[0]?.message).toContain('TS2304');
    // The escapes are for a terminal; a toast renders text.
    expect(events[0]?.message).not.toContain(ESC);
  });

  it('still reads the piped tsc shape', () => {
    const { win, events } = recordingWindow();
    new BuildWatcher('s1', win).processChunk(
      "src/foo.ts(10,5): error TS2304: Cannot find name 'x'.\n"
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.location).toBe('src/foo.ts:10:5');
  });

  it("reads eslint's default formatter, where the path is its own line", () => {
    const { win, events } = recordingWindow();
    new BuildWatcher('s1', win).processChunk(
      `${ESC}[0m${ESC}[4mC:\\repo\\src\\a.ts${ESC}[24m${ESC}[0m\n` +
        `${ESC}[0m  ${ESC}[2m12:7${ESC}[22m  ${ESC}[31merror${ESC}[39m  ` +
        `Unexpected console statement  ${ESC}[2mno-console${ESC}[22m${ESC}[0m\n`
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.source).toBe('eslint');
    expect(events[0]?.location).toBe('C:\\repo\\src\\a.ts:12:7');
    expect(events[0]?.message).toBe('Unexpected console statement');
  });

  it('leaves lint warnings alone — this repo ships them on purpose', () => {
    // CLAUDE.md: unused-import cleanup is an ESLint warning, not a TS error.
    // A toast per warning would spam on the first `npm run lint`.
    const { win, events } = recordingWindow();
    new BuildWatcher('s1', win).processChunk(
      'C:\\repo\\src\\a.ts\n  2:17  warning  Unexpected any  @typescript-eslint/no-explicit-any\n'
    );
    expect(events).toHaveLength(0);
  });

  it('suppresses the same error while it repeats', () => {
    const { win, events } = recordingWindow();
    const w = new BuildWatcher('s1', win);
    const line = "src/foo.ts(10,5): error TS2304: Cannot find name 'x'.\n";
    w.processChunk(line);
    w.processChunk(line);
    w.processChunk(line);
    expect(events).toHaveLength(1);
  });

  it('carries the session it came from', () => {
    const { win, events } = recordingWindow();
    new BuildWatcher('term-7', win).processChunk('src/foo.ts(1,1): error TS1005: x expected.\n');
    expect(events[0]?.sessionId).toBe('term-7');
  });
});

/* ── the wire ─────────────────────────────────────────────────────────────── */

const liveManagers: Array<InstanceType<typeof TerminalManager>> = [];
afterEach(() => {
  for (const m of liveManagers.splice(0)) m.disposeAll();
});

async function until<T>(probe: () => T | null, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = probe();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * A profile whose "shell" is node printing one compiler error and exiting.
 * `spawnShim` passes `args` straight through, so this is a real process on the
 * real output path — the same `appendBuffer` a pty session feeds.
 */
const TSC_LINE = "src/foo.ts(10,5): error TS2304: Cannot find name 'x'.";

async function sessionPrinting(
  manager: InstanceType<typeof TerminalManager>,
  profileId: string,
  agent: boolean
): Promise<void> {
  await manager.saveProfile({
    id: profileId,
    name: profileId,
    shell: process.execPath,
    args: ['-e', `console.log(${JSON.stringify(TSC_LINE)})`],
  });
  await manager.create({ profileId, agent });
}

describe('the terminal feeds the watcher', () => {
  it("broadcasts an error from the user's own session", async () => {
    const { win, events } = recordingWindow();
    const manager = new TerminalManager(win);
    liveManagers.push(manager);

    await sessionPrinting(manager, 'watcher-user', false);

    const first = await until(() => events[0] ?? null);
    expect(first.source).toBe('typescript');
    expect(first.location).toBe('src/foo.ts:10:5');
  });

  it("stays out of the agent's way", async () => {
    // The agent reads its own command output and fixes what it finds. A toast
    // per tsc error during an agent build is a wall in front of the work.
    const { win, events } = recordingWindow();
    const manager = new TerminalManager(win);
    liveManagers.push(manager);

    await sessionPrinting(manager, 'watcher-agent', true);

    // Give the process the same room the passing test needs, then assert none.
    await new Promise((r) => setTimeout(r, 1200));
    expect(events).toHaveLength(0);
  });
});
