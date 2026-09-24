import { describe, it, expect, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { LspHost } from './lsp-host';
import { TsServerHost } from './tsserver';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * The TypeScript outline, which was never once produced.
 *
 * `read_file` returns `DEFAULT_WINDOW_LINES` and then — when a language server
 * can supply one — the file's symbols with their line numbers. The guide calls
 * that outline "what makes the cut affordable", because a model told only that
 * 1,700 more lines exist cannot choose a range.
 *
 * Measured across every `read_file` result in this machine's archive
 * (2026-09-22): 86 reads, 33 of them CUT, and **zero carrying an outline**.
 *
 * The cause is the one the non-TS branch twenty lines below was fixed for, in
 * its own words: "A server answers documentSymbol out of its own document
 * store, and that store is filled by didOpen. Asking about a file it was never
 * sent returns nothing." tsserver is stricter still — probed directly against
 * this repository, `navtree` on an unopened file does not answer empty, it
 * THROWS `Error processing request. No Project.`, which `outline`'s catch turns
 * into null. One `open` ahead of it and the same call answers.
 *
 * This suite spawns a real tsserver, which is why it is slow and why it closes
 * it in `afterEach` — the rule every spawning test here follows.
 */

let host: LspHost | null = null;
let dir: string | null = null;

afterEach(async () => {
  if (host) await host.stop().catch(() => undefined);
  host = null;
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  dir = null;
});

const SOURCE = [
  'export interface Shape {',
  '  kind: string;',
  '}',
  '',
  'export function area(s: Shape): number {',
  '  return s.kind.length;',
  '}',
  '',
  'export class Box {',
  '  width = 1;',
  '}',
  '',
].join('\n');

describe('outline over TypeScript', () => {
  it('answers with the file’s symbols, on a file nobody opened first', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-outline-'));
    const file = path.join(dir, 'shapes.ts');
    await fs.writeFile(file, SOURCE, 'utf8');
    // A project tsserver will accept. Without one it answers "No Project" to
    // everything, which is a different failure from the one under test.
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );

    host = new LspHost();
    await host.start(dir);
    expect(host.isRunning(), 'no tsserver, so this proves nothing').toBe(true);

    const symbols = await host.outline(file, 2, SOURCE);
    expect(symbols, 'the outline was null — the cut has no shape to offer').not.toBeNull();
    const names = (symbols ?? []).map((s) => s.name);
    expect(names).toContain('area');
    expect(names).toContain('Box');
    expect(names).toContain('Shape');
  }, 60_000);

  it('outlines the CONTENT it was handed, not what is on disk', async () => {
    // `read_file` passes the text it just read. The bytes the model was shown
    // are the bytes the shape must describe — the same rule the non-TS branch
    // follows when it opens a document with `content ?? readFile`.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-outline-'));
    const file = path.join(dir, 'drift.ts');
    await fs.writeFile(file, 'export const onDisk = 1;\n', 'utf8');
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );

    host = new LspHost();
    await host.start(dir);
    const symbols = await host.outline(file, 2, 'export function inMemoryOnly(): void {}\n');
    expect((symbols ?? []).map((s) => s.name)).toContain('inMemoryOnly');
  }, 60_000);

  it('gives each symbol the line it ENDS on', async () => {
    // `read_file`'s `symbol` reads start..end, so an end that is off by one
    // cuts a closing brace and one that is missing reads to the next symbol.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-outline-'));
    const file = path.join(dir, 'shapes.ts');
    await fs.writeFile(file, SOURCE, 'utf8');
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );

    host = new LspHost();
    await host.start(dir);
    const symbols = await host.outline(file, 2, SOURCE);
    const span = (name: string) => {
      const s = (symbols ?? []).find((o) => o.name === name);
      return s ? [s.line, s.endLine] : null;
    };
    expect(span('Shape')).toEqual([1, 3]);
    expect(span('area')).toEqual([5, 7]);
    expect(span('Box')).toEqual([9, 11]);
  }, 60_000);
});

describe('restarting on the SAME root', () => {
  it('comes back up and still answers', async () => {
    // `restart()` is what the package.json watcher calls, because a
    // dependency install can change which TypeScript resolves. It is the one
    // caller that wants the root it is already on - every other went to
    // `rebind`, which takes the root it is given. A mutant turning this into
    // a plain stop would kill the server on every `npm install`, silently,
    // since both readers answer null when none is reachable.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-restart-'));
    const file = path.join(dir, 'shapes.ts');
    await fs.writeFile(file, SOURCE, 'utf8');
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );

    host = new LspHost();
    await host.start(dir);
    expect(host.isRunning()).toBe(true);

    await host.restart();
    expect(host.isRunning(), 'a restart left nothing running').toBe(true);
    const symbols = await host.outline(file, 2, SOURCE);
    expect((symbols ?? []).map((s) => s.name), 'it came back on no project').toContain('Box');
  }, 90_000);
});

describe('stopping a server that answered', () => {
  it('does not throw on the ordinary path', async () => {
    // `stop()` guards `if (!this.proc) return` BEFORE its await, then
    // dereferences `this.proc` in the `finally` — and the `exit` request it
    // just sent is what makes the process leave and the field go null. So the
    // normal teardown threw, measured with a server still running a
    // millisecond earlier: `stillRunning=true | STOP THREW Cannot read
    // properties of null (reading 'kill')`.
    //
    // Asked of `TsServerHost` and not of `LspHost`, deliberately: the wrapper
    // is `this.ts.stop().catch(() => undefined)` and `restart` swallows it the
    // same way, which is why nothing ever showed this and why a restart could
    // not tell a real failure from it. A test of the wrapper would pass on a
    // teardown that throws every time.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-stop-'));
    const file = path.join(dir, 'a.ts');
    await fs.writeFile(file, 'export const a = 1;\n', 'utf8');
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );
    const ts = new TsServerHost();
    await ts.start(dir);
    // The same sequence the probe used: a served request, then teardown.
    await ts.openFile(file, 'export const a = 1;\n');
    await ts.navTree(file).catch(() => undefined);
    expect(ts.isRunning()).toBe(true);
    expect(ts.tsserverPath(), 'a running server named no tsserver').toBeTruthy();
    await expect(ts.stop()).resolves.toBeUndefined();
    expect(ts.isRunning(), 'it reported running after a clean stop').toBe(false);
    // The path is about a LIVE server: doctor prints "tsserver ready · <copy>"
    // from it, and a stale one would name a copy nothing is using.
    expect(ts.tsserverPath(), 'it named a tsserver after the server was gone').toBeNull();
    // Twice, because the guard is what makes the second call a no-op and a
    // mutation sweep found it untested: with `if (!proc) return` removed,
    // everything above still passed.
    await expect(ts.stop()).resolves.toBeUndefined();
  }, 60_000);

  it('is a no-op on a server that was never started', async () => {
    // The other half of the same guard. Nothing spawned, nothing to kill.
    await expect(new TsServerHost().stop()).resolves.toBeUndefined();
  });
});

/**
 * The copy of TypeScript the app ships, found from a process that has no
 * `__filename`.
 *
 * `tsserver.ts` prefers the workspace's own TypeScript and falls back to the
 * app's. The fallback walks `node_modules` up from this module's own file —
 * and the CLI loads `src/main` as ESM, where `__filename` does not exist.
 * `cjsFilename()` was introduced to stop the ReferenceError that caused, and
 * it answers null there, so the branch was skipped entirely and the fallback
 * stayed dead. Nobody noticed because nothing in `src/cli` built an `LspHost`
 * at all; the moment one was wired, a real `vellum task` in a project without
 * its own TypeScript cut a 1,200-line file and offered no outline.
 *
 * Vitest runs with `__filename` DEFINED, so every arm of this passes here for
 * the wrong reason. The question can only be asked in a child process loading
 * the module as real ESM — the shape `module-dir.test.ts` uses for the same
 * reason.
 */
describe('resolving tsserver where `__filename` does not exist', () => {
  const probeSource = (root: string): string =>
    [
      // The CLI's own entry does exactly this before it touches `src/main`:
      // the stub's resolve hook is what makes an extensionless specifier
      // find its `.ts`. Without it the probe cannot even load the module,
      // and a test that cannot load it proves nothing about how it resolves.
      `const stub = await import(${JSON.stringify(
        pathToFileURL(path.resolve(__dirname, '..', '..', 'cli', 'stubs', 'electron-stub.mjs')).href
      )}); await stub.installElectronStub();`,
      `const { TsServerHost } = await import(${JSON.stringify(
        pathToFileURL(path.join(__dirname, 'tsserver.ts')).href
      )});`,
      'const host = new TsServerHost();',
      'let answer;',
      `try { await host.start(${JSON.stringify(root)}); answer = host.isRunning() ? 'running' : 'silent'; }`,
      'catch (err) { answer = String(err && err.message); }',
      'await host.stop().catch(() => undefined);',
      'process.stdout.write(answer);',
    ].join('\n');

  const run = (root: string, resources: string | null): string =>
    execFileSync(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', '--input-type=module', '--eval', probeSource(root)],
      {
        encoding: 'utf8',
        env: resources
          ? { ...process.env, VELLUM_RESOURCES_DIR: resources }
          : (() => {
              const e = { ...process.env };
              delete e['VELLUM_RESOURCES_DIR'];
              return e;
            })(),
      }
    );

  it('starts on a project that has no TypeScript of its own', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-no-ts-'));
    await fs.writeFile(path.join(dir, 'a.ts'), 'export const a = 1;\n', 'utf8');
    await fs.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true }, include: ['*.ts'] }),
      'utf8'
    );
    // What the CLI's bin shim declares, and the only thing that can point at
    // the app's own package from a process with no module globals.
    const resources = path.resolve(__dirname, '..', '..', '..', 'resources');
    expect(run(dir, resources)).toBe('running');
  }, 90_000);

  it('and says so plainly when nothing can tell it where the app is', async () => {
    // The negative arm is why the positive one means anything: with no
    // workspace copy AND no declared resources directory there is genuinely
    // no TypeScript to find, and the refusal names the way out.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-no-ts-'));
    await fs.writeFile(path.join(dir, 'a.ts'), 'export const a = 1;\n', 'utf8');
    expect(run(dir, null)).toMatch(/tsserver not found/);
  }, 90_000);
});
