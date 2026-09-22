import { describe, it, expect, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { LspHost } from './lsp-host';
import { TsServerHost } from './tsserver';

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
    await expect(ts.stop()).resolves.toBeUndefined();
    expect(ts.isRunning(), 'it reported running after a clean stop').toBe(false);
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
