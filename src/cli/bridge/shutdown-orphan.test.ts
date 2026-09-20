import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * What a shutdown that exits the process owes the shells it started.
 *
 * `shell-runner.test.ts` proves `stopAllBackground()` lets a process EXIT —
 * a statement about libuv in the parent. This is the other half and it is
 * about the CHILD: a background session is a detached tree, and
 * `serve.ts`'s SIGINT handler ends with `process.exit(0)`, which on Windows
 * kills that process and nothing below it. So a `vellum serve` the user
 * interrupts leaves every dev server the agent started holding its port,
 * with the command looking like it shut down cleanly — the same shape the
 * desktop's `disposeAll` was fixed for on 2026-09-20, from the other half of
 * the product.
 *
 * Both arms run a real process because that is the only place the claim
 * lives; the negative arm is why the positive one means anything.
 */
describe('a shutdown that exits owes back its background shells', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  const asUrl = (rel: string): string => pathToFileURL(path.join(ROOT, rel)).href;
  /** Odd, high, and unlikely to collide with a dev server someone is running. */
  const PORT_ORPHAN = 4453;
  const PORT_STOPPED = 4454;
  /** The parent settles its background start in 2.5s; this is the whole run. */
  const RUN_MS = 25_000;

  let scratch: string | null = null;
  afterEach(async () => {
    // The negative arm makes an orphan ON PURPOSE. Nothing else will reap it,
    // and `run-tests.mjs`'s sweep only sees the tree under the vitest process.
    await reap(PORT_ORPHAN);
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    scratch = null;
  });

  const listening = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const sock = net.connect({ port, host: '127.0.0.1' });
      const done = (answer: boolean): void => {
        sock.destroy();
        resolve(answer);
      };
      sock.once('connect', () => done(true));
      sock.once('error', () => done(false));
      sock.setTimeout(1_500, () => done(false));
    });

  /** Kill whatever holds a port, so a deliberate orphan does not outlive the run. */
  const reap = async (port: number): Promise<void> => {
    if (!(await listening(port))) return;
    const out = await new Promise<string>((resolve) => {
      const p = spawn('netstat', ['-ano'], { windowsHide: true });
      let text = '';
      p.stdout.on('data', (b) => {
        text += String(b);
      });
      p.on('error', () => resolve(''));
      p.on('close', () => resolve(text));
    });
    const pids = new Set<string>();
    for (const line of out.split('\n')) {
      if (!line.includes(`:${port}`) || !line.includes('LISTENING')) continue;
      const pid = line.trim().split(/\s+/).pop();
      if (pid && pid !== '0') pids.add(pid);
    }
    for (const pid of pids) {
      await new Promise<void>((resolve) => {
        const k = spawn('taskkill', ['/T', '/F', '/PID', pid], {
          windowsHide: true,
          stdio: 'ignore',
        });
        k.on('error', () => resolve());
        k.on('close', () => resolve());
      });
    }
  };

  /**
   * Runs `serve.ts`'s shutdown shape in a real process: start a background
   * server, optionally hand the shells back, then `process.exit(0)`.
   */
  const runShutdown = async (stopFirst: boolean, port: number): Promise<string> => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-shutdown-'));
    const fixture = path.join(scratch, 'shutdown.ts');
    const server =
      `node -e "require('http').createServer((q,r)=>r.end('up')).listen(${port},` +
      `()=>console.log('listening on http://localhost:${port}'))"`;
    fs.writeFileSync(
      fixture,
      [
        `const stub = await import(${JSON.stringify(asUrl('src/cli/stubs/electron-stub.mjs'))});`,
        'await stub.installElectronStub();',
        `const mod = await import(${JSON.stringify(asUrl('src/cli/bridge/shell-runner.ts'))});`,
        'const runner = mod.createShellRunner(process.cwd());',
        `const s = await runner.startBackground(${JSON.stringify(server)}, process.cwd(), 2500);`,
        "console.log('STARTED ' + s.id);",
        stopFirst ? 'await runner.stopAllBackground();' : '// deliberately kept',
        // Verbatim the last line of serve.ts's shutdown().
        'process.exit(0);',
      ].join('\n'),
      'utf8'
    );

    const child = spawn(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', fixture],
      { stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT }
    );
    let said = '';
    child.stdout.on('data', (b) => {
      said += String(b);
    });
    child.stderr.on('data', (b) => {
      said += String(b);
    });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), RUN_MS);
      child.on('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return said;
  };

  it('leaves the server running when it just exits — what serve.ts does today', async () => {
    const said = await runShutdown(false, PORT_ORPHAN);
    expect(said, `the fixture never started its server: ${said}`).toContain('STARTED');
    // The parent is gone and the grandchild is not. `process.exit` ends one
    // process; the tree beneath it is nobody's business but the runner's.
    expect(
      await listening(PORT_ORPHAN),
      'a background shell no longer outlives the process that started it'
    ).toBe(true);
  }, 60_000);

  it('releases it when the shells are handed back first', async () => {
    const said = await runShutdown(true, PORT_STOPPED);
    expect(said, `the fixture never started its server: ${said}`).toContain('STARTED');
    // `stopBackground` resolves `closed` only once the tree is really gone,
    // which is what makes this safe to await immediately before an exit.
    expect(await listening(PORT_STOPPED), 'the port is still held after stopAllBackground').toBe(
      false
    );
  }, 60_000);
});

/**
 * Whether the hosts that outlive a turn actually hand the shells back.
 *
 * `AgentBridge` owns the `ShellRunner`, so `shutdown()` is the only place
 * that can, and its three callers have to await it or the exit cuts the kill
 * off mid-flight — `killProcessTree` SPAWNS `taskkill` on Windows, and a
 * spawn that has been requested and not yet made does not survive
 * `process.exit`. The source is the seam: these paths need a provider, a key
 * and a TTY, so there is nothing a unit test can hold.
 */
describe('the long-lived CLI hosts hand their shells back', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  const read = (rel: string): string =>
    fs
      .readFileSync(path.join(ROOT, rel), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ');

  it('the bridge stops them in shutdown(), and waits for it', () => {
    // `await`, not just the call: `stopBackground` resolves `closed` when the
    // tree is really gone, and dropping that wait is the whole bug one layer
    // in — the caller would await a promise that had already resolved.
    expect(read('src/cli/bridge/agent-bridge.ts')).toMatch(
      /shutdown:\s*async\s*\(\)[\s\S]{0,900}?await\s+terminal\.stopAllBackground\(\)/
    );
  });

  it('every caller awaits it, or the kill is cut off by the exit', () => {
    for (const file of [
      'src/cli/sub-commands/chat.ts',
      'src/cli/sub-commands/serve.ts',
      'src/cli/sub-commands/serve-agent.ts',
    ]) {
      const src = read(file);
      // The BRIDGE's shutdown specifically — `serve.ts` has a local function
      // of the same name, and a `void shutdown()` in its signal handler is
      // right: that function awaits everything and exits at its own end.
      const call = /\b(?:bridge|agent)\??\.shutdown\(\)/g;
      const found = src.match(call) ?? [];
      expect(found.length, `${file} no longer calls the bridge's shutdown()`).toBeGreaterThan(0);
      for (const m of src.matchAll(call)) {
        const before = src.slice(Math.max(0, m.index - 40), m.index);
        expect(
          /await\s+$|=>\s*$|return\s+$/.test(before),
          `${file}: \`${m[0]}\` is fired and forgotten — the exit will cut the kill off`
        ).toBe(true);
      }
    }
  });
});
