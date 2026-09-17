import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { refreshTouched } from './refresh-touched';
import { serializeBrainDoc, parseBrainDoc, hashLine } from './brain-doc';

/**
 * Decay is noticed by the turn that causes it.
 *
 * The anchor apparatus was built to detect a line that moved, and the only
 * thing that ran it was a menu row nobody clicks. Notes written on Monday
 * still quoted Monday's line numbers on Friday.
 */

let root: string;
const BRAIN = path.join('.vellum', 'brain');

const QUOTE = 'export function resolvePath(p: string) {';
const SOURCE = ['import { safe } from "./safe";', QUOTE, '  return safe(p);', '}'];

async function writeSeams(claims: Array<{ text: string; path: string; line: number }>): Promise<void> {
  await fs.mkdir(path.join(root, BRAIN), { recursive: true });
  await fs.writeFile(
    path.join(root, BRAIN, 'seams.md'),
    serializeBrainDoc({
      section: 'seams',
      generatedAt: 1000,
      model: 'test',
      claims: claims.map((c) => ({
        text: c.text,
        anchor: { path: c.path, line: c.line, hash: hashLine(SOURCE[c.line - 1] ?? '') },
        stale: false,
      })),
    }),
    'utf-8'
  );
}

async function readSeams() {
  return parseBrainDoc(await fs.readFile(path.join(root, BRAIN, 'seams.md'), 'utf-8'), 'seams');
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-refresh-'));
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'a.ts'), SOURCE.join('\n'), 'utf-8');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('refreshTouched', () => {
  it('follows a claim whose line moved down the file', async () => {
    await writeSeams([{ text: 'Paths go through resolvePath.', path: 'src/a.ts', line: 2 }]);
    // Two lines inserted at the top: the quoted line is now line 4.
    await fs.writeFile(
      path.join(root, 'src', 'a.ts'),
      ['// a new header', '// and another', ...SOURCE].join('\n'),
      'utf-8'
    );

    const out = await refreshTouched(root, ['src/a.ts']);
    expect(out.reanchored).toBe(1);
    expect((await readSeams()).claims[0]!.anchor).toMatchObject({ line: 4, path: 'src/a.ts' });
  });

  it('marks a claim whose line is gone, and keeps its text', async () => {
    await writeSeams([{ text: 'Paths go through resolvePath.', path: 'src/a.ts', line: 2 }]);
    await fs.writeFile(path.join(root, 'src', 'a.ts'), 'export function other() {}\n', 'utf-8');

    expect((await refreshTouched(root, ['src/a.ts'])).stale).toBe(1);
    const claim = (await readSeams()).claims[0]!;
    expect(claim.stale).toBe(true);
    // A stale claim is marked, never deleted: the text is what a rebuild needs.
    expect(claim.text).toBe('Paths go through resolvePath.');
  });

  it('leaves a claim anchored to a file this turn did not write', async () => {
    await writeSeams([{ text: 'Paths go through resolvePath.', path: 'src/a.ts', line: 2 }]);
    await fs.writeFile(path.join(root, 'src', 'a.ts'), 'nothing like it\n', 'utf-8');

    // The file changed, but the turn wrote somewhere else — re-reading every
    // anchored file on every turn is the expensive sweep this replaced.
    expect(await refreshTouched(root, ['src/elsewhere.ts'])).toEqual({
      reanchored: 0,
      stale: 0,
      cleared: 0,
    });
    expect((await readSeams()).claims[0]!.stale).toBe(false);
  });

  it('does no work at all for a turn that wrote nothing', async () => {
    await writeSeams([{ text: 'Paths go through resolvePath.', path: 'src/a.ts', line: 2 }]);
    expect(await refreshTouched(root, [])).toEqual({ reanchored: 0, stale: 0, cleared: 0 });
  });

  it('survives a workspace with no Marginalia in it', async () => {
    await expect(refreshTouched(root, ['src/a.ts'])).resolves.toEqual({
      reanchored: 0,
      stale: 0,
      cleared: 0,
    });
  });

  it('accepts the separator the host actually hands it', async () => {
    // Anchors are stored POSIX; a Windows caller passes `src\a.ts`.
    await writeSeams([{ text: 'Paths go through resolvePath.', path: 'src/a.ts', line: 2 }]);
    await fs.writeFile(
      path.join(root, 'src', 'a.ts'),
      ['// moved', ...SOURCE].join('\n'),
      'utf-8'
    );
    expect((await refreshTouched(root, [`src${path.sep}a.ts`])).reanchored).toBe(1);
  });
});
