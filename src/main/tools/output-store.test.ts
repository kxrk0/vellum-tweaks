import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));

const { ToolOutputStore, overflows, MAX_LINES, RETENTION_MS } = await import('./output-store');

/** Over both budgets, so trimming actually saves something worth saving. */
const bigContent = (): string =>
  Array.from({ length: 5000 }, (_, i) => `line ${i} ${'padding'.repeat(3)}`).join('\n');

let dir: string;
let store: InstanceType<typeof ToolOutputStore>;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-out-'));
  store = new ToolOutputStore(dir);
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('overflows', () => {
  it('passes a result that fits', () => {
    expect(overflows('short')).toBe(false);
  });

  it('catches a result that is long in lines but small in bytes', () => {
    // The byte cap alone would let 200k narrow lines through — a wide grep
    // hits this shape, not the size one.
    expect(overflows('x\n'.repeat(MAX_LINES + 1))).toBe(true);
  });

  it('catches a result that is one enormous line', () => {
    expect(overflows('x'.repeat(40_000))).toBe(true);
  });
});

describe('bound', () => {
  it('returns a fitting result untouched and writes nothing', async () => {
    const result = await store.bound('all good', 'toolu_1');
    expect(result.content).toBe('all good');
    expect(result.outputPath).toBeUndefined();
    await expect(fs.readdir(dir)).resolves.toEqual([]);
  });

  it('saves the full text and hands back a preview that names it', async () => {
    const content = bigContent();
    const result = await store.bound(content, 'toolu_abc');

    expect(result.outputPath).toMatch(/^\/\/tool-output\/tool_[a-z0-9]+_toolu_abc\.txt$/);
    expect(result.content.length).toBeLessThan(content.length);
    // The preview has to say where the rest went, or saving it was pointless.
    expect(result.content).toContain(result.outputPath!);
    expect(result.content).toContain('read_file');

    const [file] = await fs.readdir(dir);
    await expect(fs.readFile(path.join(dir, file!), 'utf-8')).resolves.toBe(content);
  });

  it('keeps the head and the tail of what it trimmed', async () => {
    const { content: preview } = await store.bound(bigContent(), 'toolu_1');
    expect(preview).toContain('line 0 ');
    expect(preview).toContain('line 4999 ');
  });

  it('still returns a usable preview when the write fails', async () => {
    // Disk full, permissions, a racing sweep — losing the file is not a reason
    // to fail the tool call.
    const broken = new ToolOutputStore(path.join(dir, 'nope', '\0invalid'));
    const content = bigContent();
    const result = await broken.bound(content, 'toolu_1');
    expect(result.outputPath).toBeUndefined();
    // Trimmed, and the marker falls back to advising a narrower re-run
    // instead of naming a file that was never written.
    expect(result.content.length).toBeLessThan(content.length);
    expect(result.content).toContain('hidden');
    expect(result.content).not.toContain('//tool-output/');
  });

  it('leaves a line-heavy but small result alone rather than paying for a marker', async () => {
    // 2,010 one-character lines break the line cap and sit far inside the
    // character cap. Hiding ten of them costs more in marker text than it
    // saves, so nothing is trimmed and nothing is written.
    const content = 'x\n'.repeat(MAX_LINES + 10);
    const result = await store.bound(content, 'toolu_1');
    expect(result.content).toBe(content);
    expect(result.outputPath).toBeUndefined();
    await expect(fs.readdir(dir)).resolves.toEqual([]);
  });

  it('sanitises a hostile tool id out of the filename', async () => {
    const result = await store.bound(bigContent(), '../../etc/passwd');
    expect(result.outputPath).not.toContain('..');
    expect(result.outputPath).not.toContain('/etc/');
    const [file] = await fs.readdir(dir);
    expect(file).toMatch(/^tool_[a-z0-9]+_etcpasswd\.txt$/);
  });
});

describe('sweep', () => {
  it('removes files past the retention window and keeps fresh ones', async () => {
    await store.bound(bigContent(), 'aaa');
    await store.bound(bigContent(), 'bbb');
    const files = (await fs.readdir(dir)).sort();
    expect(files).toHaveLength(2);
    const staleFile = files[1]!;

    const old = new Date(Date.now() - RETENTION_MS - 5000);
    await fs.utimes(path.join(dir, staleFile), old, old);

    expect(await store.sweep()).toBe(1);
    const left = await fs.readdir(dir);
    expect(left).toEqual([files[0]]);

    // A sweep far enough in the future takes the fresh one too.
    expect(await store.sweep(Date.now() + RETENTION_MS + 1000)).toBe(1);
    await expect(fs.readdir(dir)).resolves.toEqual([]);
  });

  it('is a no-op when nothing has been written', async () => {
    const empty = new ToolOutputStore(path.join(dir, 'never-created'));
    await expect(empty.sweep()).resolves.toBe(0);
  });

  it('leaves files it did not write alone', async () => {
    await fs.writeFile(path.join(dir, 'notes.txt'), 'user file', 'utf-8');
    const old = new Date(Date.now() - RETENTION_MS - 5000);
    await fs.utimes(path.join(dir, 'notes.txt'), old, old);
    expect(await store.sweep()).toBe(0);
    await expect(fs.readdir(dir)).resolves.toEqual(['notes.txt']);
  });
});
