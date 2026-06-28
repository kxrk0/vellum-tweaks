import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { runPluginScript } from './script-runner';

const tmpRoot = path.join(os.tmpdir(), `vellum-plugin-script-${Date.now()}`);

async function writeScript(name: string, body: string): Promise<string> {
  const file = path.join(tmpRoot, name);
  await fs.writeFile(file, body, 'utf8');
  return file;
}

describe('runPluginScript', () => {
  beforeAll(async () => {
    await fs.mkdir(tmpRoot, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('runs a synchronous execute() that returns a string', async () => {
    const script = await writeScript(
      'ok-string.mjs',
      `export function execute(input) { return 'hello ' + (input?.name ?? 'world'); }`
    );
    const r = await runPluginScript(script, { name: 'vellum' }, 5_000);
    expect(r.isError).toBeFalsy();
    expect(r.content).toBe('hello vellum');
  });

  it('runs an async execute() that returns { content }', async () => {
    const script = await writeScript(
      'ok-object.mjs',
      `export async function execute(input) { return { content: 'count: ' + Object.keys(input).length }; }`
    );
    const r = await runPluginScript(script, { a: 1, b: 2 }, 5_000);
    expect(r.isError).toBeFalsy();
    expect(r.content).toBe('count: 2');
  });

  it('reports a structured error when execute() throws', async () => {
    const script = await writeScript(
      'throws.mjs',
      `export function execute() { throw new Error('boom'); }`
    );
    const r = await runPluginScript(script, {}, 5_000);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/boom/);
  });

  it('reports an error when the module does not export execute()', async () => {
    const script = await writeScript(
      'no-execute.mjs',
      `export const notIt = 1;`
    );
    const r = await runPluginScript(script, {}, 5_000);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/must export an execute/);
  });

  it('rejects malformed return values', async () => {
    const script = await writeScript(
      'bad-return.mjs',
      `export function execute() { return 42; }`
    );
    const r = await runPluginScript(script, {}, 5_000);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/must return a string/i);
  });

  it('terminates a script that exceeds its timeout', async () => {
    const script = await writeScript(
      'slow.mjs',
      `export async function execute() {
         await new Promise((r) => setTimeout(r, 10_000));
         return 'never';
       }`
    );
    const start = Date.now();
    const r = await runPluginScript(script, {}, 300);
    const elapsed = Date.now() - start;
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/timed out/i);
    // Generous upper bound — should be well under the 10s sleep.
    expect(elapsed).toBeLessThan(3000);
  });

  it('returns an error when the script path does not exist', async () => {
    const r = await runPluginScript(
      path.join(tmpRoot, 'does-not-exist.mjs'),
      {},
      5_000
    );
    expect(r.isError).toBe(true);
  });
});
