import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The property `stopAll` exists for: a process that started MCP servers can
 * still EXIT.
 *
 * `getStatuses()` going 'disconnected' is a statement about a map. What
 * `vellum task` needs is that libuv has nothing left to hold, and the only
 * honest way to see that is to run it in a real process and watch the exit —
 * the same reason `shell-runner.test.ts` spawns for the background-session
 * half of this. A stdio MCP server is a spawned child with piped streams and
 * nothing unrefs them, so before `stopAll` a one-shot run that had servers
 * configured would have hung after finishing its work: measured at 20s and
 * still standing, against 1s with the servers closed.
 *
 * Both halves run the REAL manager through the CLI's own loader hook, so the
 * import graph (`@shared/…`, the electron stub's userData mapping) is the one
 * the command uses.
 */
describe('a one-shot run holding MCP servers can exit', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  const asUrl = (rel: string): string => pathToFileURL(path.join(ROOT, rel)).href;
  const SDK = pathToFileURL(
    path.join(ROOT, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm')
  ).href;
  /** Long enough for a local spawn and a close; short enough that a
   *  regression reports in seconds rather than holding the suite. */
  const EXIT_WALL_MS = 20_000;
  /** The negative arm waits out a hang that never ends, so its clock is the
   *  whole cost of the test. Measured, the positive arm exits in ~1s, so this
   *  is five times the window in which an exit would have happened — enough to
   *  mean something, and not twenty seconds on every suite run. */
  const HANG_WALL_MS = 5_000;

  let scratch: string | null = null;
  afterEach(() => {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    scratch = null;
  });

  /** A minimal real MCP server over stdio — one read-only tool. */
  const writeServer = (dir: string): string => {
    const file = path.join(dir, 'server.mjs');
    fs.writeFileSync(
      file,
      [
        `const B = ${JSON.stringify(SDK)};`,
        "const { Server } = await import(B + '/server/index.js');",
        "const { StdioServerTransport } = await import(B + '/server/stdio.js');",
        "const { ListToolsRequestSchema } = await import(B + '/types.js');",
        "const server = new Server({ name: 'probe', version: '1.0.0' }, { capabilities: { tools: {} } });",
        'server.setRequestHandler(ListToolsRequestSchema, async () => ({',
        "  tools: [{ name: 'ping', description: 'answers pong', inputSchema: { type: 'object', properties: {} } }],",
        '}));',
        'await server.connect(new StdioServerTransport());',
      ].join('\n'),
      'utf8'
    );
    return file;
  };

  /** Runs a fixture that starts the server and then either stops it or does not. */
  const runFixture = async (
    stop: boolean,
    wallMs: number
  ): Promise<{ outcome: string; said: string }> => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-mcp-exit-'));
    const serverFile = writeServer(scratch);
    fs.mkdirSync(path.join(scratch, '.vellum'), { recursive: true });
    fs.writeFileSync(
      path.join(scratch, '.vellum', 'mcp.json'),
      JSON.stringify([
        {
          name: 'probe',
          transport: 'stdio',
          command: process.execPath,
          args: [serverFile],
          enabled: true,
        },
      ]),
      'utf8'
    );

    const fixture = path.join(scratch, 'one-shot.ts');
    fs.writeFileSync(
      fixture,
      [
        `const stub = await import(${JSON.stringify(asUrl('src/cli/stubs/electron-stub.mjs'))});`,
        'await stub.installElectronStub();',
        `const mod = await import(${JSON.stringify(asUrl('src/main/mcp/manager.ts'))});`,
        'const win = { isDestroyed: () => true, webContents: { send: () => {} } };',
        'const mgr = new mod.MCPManager(win);',
        `await mgr.loadConfig(${JSON.stringify(scratch)});`,
        'await mgr.startAll();',
        // console.log, not process.stdout.write: the fixture is source code
        // inside a string, and an escape here has to survive being written out
        // before it means anything.
        "console.log('STARTED ' + mgr.listTools().length);",
        stop ? 'await mgr.stopAll();' : '// deliberately left running',
        'process.exitCode = 0;',
        '// Nothing below: if this process exits, nothing was left referenced.',
      ].join('\n'),
      'utf8'
    );

    const child = spawn(
      process.execPath,
      [
        '--experimental-transform-types',
        '--no-warnings',
        '--import',
        'data:text/javascript,' +
          encodeURIComponent(
            'import { register } from "node:module"; import { pathToFileURL } from "node:url"; ' +
              `register(${JSON.stringify(asUrl('src/cli/stubs/electron-stub.mjs'))}, pathToFileURL("./"));`
          ),
        fixture,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT }
    );
    let said = '';
    child.stdout.on('data', (b) => {
      said += String(b);
    });
    child.stderr.on('data', (b) => {
      said += String(b);
    });

    const outcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('HUNG'), wallMs);
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve(`exit ${code}`);
      });
    });
    if (outcome === 'HUNG') {
      // The server child is the parent's stdin away from death, so ending the
      // parent is enough — but be explicit rather than leave a survivor for
      // the run-tests sweep to find.
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
    return { outcome, said };
  };

  it('exits once its servers are stopped', async () => {
    const { outcome, said } = await runFixture(true, EXIT_WALL_MS);
    expect(said, 'the fixture never connected its server').toContain('STARTED 1');
    expect(outcome, `the process did not exit — it said: ${said}`).toBe('exit 0');
  }, 40000);

  it('hangs when they are not — what the missing teardown costs', async () => {
    const { outcome, said } = await runFixture(false, HANG_WALL_MS);
    expect(said, 'the fixture never connected its server').toContain('STARTED 1');
    // The negative arm is why the positive one means something: the handle is
    // real, and nothing else in that fixture is holding the loop.
    expect(outcome, 'a live MCP server no longer holds the process open').toBe('HUNG');
  }, 40000);

  /**
   * Whether `task.ts` actually calls it. The turn-end path needs a provider
   * and a model, so there is no unit seam to hold it; the source is the seam,
   * the same reason `tool-runner.test.ts` gates `serve.ts` by reading it.
   */
  it('vellum task closes its MCP servers before it returns', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/cli/sub-commands/task.ts'), 'utf8');
    expect(src, 'task.ts no longer stops the MCP servers it started').toMatch(
      /mcp\?\.stopAll\(\)/
    );
  });
});
