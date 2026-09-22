import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { stripComments } from '../../shared/strip-comments';
import { probeLsp } from './lsp-probe';

/**
 * What `vellum doctor` measures about the language server.
 *
 * `lspLine` is held against every state it can print in
 * `sub-commands/doctor-lines.test.ts`; this is the other half — that the
 * summary handed to it describes a real server. The distinction has bitten
 * here before: `SpendManagerLike` named a method the class does not have, so
 * a manager that was built, loaded and pointed at real data printed
 * "(spend manager unavailable)" on every readout.
 *
 * It spawns a real tsserver, which is why the probe's own teardown is the
 * thing under test.
 */

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

async function project(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-probe-'));
  dirs.push(dir);
  await fs.writeFile(path.join(dir, 'a.ts'), 'export const a = 1;\n', 'utf8');
  await fs.writeFile(
    path.join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
    'utf8'
  );
  return dir;
}

describe('probeLsp', () => {
  it('starts a server and says which TypeScript answered', async () => {
    const dir = await project();
    const summary = await probeLsp(dir);
    expect(summary.failure, 'the probe could not measure anything').toBeNull();
    expect(summary.running, 'no server came up, so doctor would report none').toBe(true);
    expect(summary.tsserverPath, 'a running server named no tsserver').toBeTruthy();
    expect(summary.tsserverPath).toMatch(/tsserver\.js$/);
    expect(summary.workspace).toBe(dir);
  }, 90_000);

  it('carries the folder it was asked about, since that decides whose copy it is', async () => {
    // `lspLine` answers "the project's own TypeScript" by testing the path
    // against this, so a summary that drops it would claim the shipped copy
    // for every project on earth.
    const dir = await project();
    const summary = await probeLsp(dir);
    expect(summary.workspace).toBe(dir);
  }, 90_000);

  it('a host that could not be built is a failure, not a clean machine', async () => {
    // `createCliLsp` answers null when `lsp/lsp-host.ts` cannot be loaded at
    // all — which is what a published install did before the bundling fix, on
    // every `await import` into main. Reported as `running: false` with no
    // reason it would print the ordinary "no TypeScript here", sending the
    // reader to install a package that would not have helped.
    const summary = await probeLsp('/w', async () => null);
    expect(summary.running).toBe(false);
    expect(summary.failure, 'an unbuildable host reported nothing wrong').toBeTruthy();
  });

  it('hands the server back — doctor is a command that exits', () => {
    // A spawned tsserver has piped streams and would hold the process open
    // after the report was printed. `run-tests.mjs` sweeps survivors after a
    // run, which is what would catch a regression at runtime; this is what
    // catches it in a diff.
    const src = stripComments(
      readFileSync(path.join(process.cwd(), 'src', 'cli', 'bridge', 'lsp-probe.ts'), 'utf-8').replace(
        /\r\n/g,
        '\n'
      )
    );
    const at = src.indexOf('} finally {');
    expect(at, 'the probe has no teardown at all').toBeGreaterThan(-1);
    expect(src.slice(at, at + 120)).toMatch(/stopLsp\(/);
  });
});
