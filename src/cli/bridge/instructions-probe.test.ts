import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { stripComments } from '../../shared/strip-comments';
import { probeInstructions } from './instructions-probe';

/**
 * What the instruction cascade costs, measured rather than guessed.
 *
 * The welcome card used to `statSync` two names in the workspace root and
 * print kilobytes. That sees neither the user's global file, nor an ancestor,
 * nor a local override, nor anything an `@include` pulled in — and the unit is
 * wrong, because the cascade is paid in TOKENS on every request.
 */

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

async function project(body: string | null): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-instr-'));
  dirs.push(dir);
  if (body !== null) await fs.writeFile(path.join(dir, 'CLAUDE.md'), body, 'utf8');
  return dir;
}

describe('probeInstructions', () => {
  it('reads the project file and prices it', async () => {
    const dir = await project('# Rules\n\nAlways use metric units.\n');
    const s = await probeInstructions(dir);
    expect(s.failure).toBeNull();
    expect(s.files.length).toBeGreaterThan(0);
    expect(s.totalTokens).toBeGreaterThan(0);
    expect(s.files.some((f) => f.path.replace(/\\/g, '/').endsWith('/CLAUDE.md'))).toBe(true);
  }, 30_000);

  it('a loader that could not be built is not a project with no instructions', async () => {
    const s = await probeInstructions('/w', async () => null);
    expect(s.files).toEqual([]);
    expect(s.failure, 'an unbuildable loader reported nothing wrong').toBeTruthy();
  });

  it('a loader that throws carries its reason', async () => {
    const s = await probeInstructions('/w', async () => ({
      load: async () => {
        throw new Error('disk is gone');
      },
      dispose: () => {},
    }));
    expect(s.failure).toContain('disk is gone');
  });

  it('disposes the loader it built, even when the read throws', async () => {
    let disposed = 0;
    await probeInstructions('/w', async () => ({
      load: async () => {
        throw new Error('nope');
      },
      dispose: () => {
        disposed += 1;
      },
    }));
    expect(disposed, 'a report that exits left a loader behind').toBe(1);
  });

  it('the welcome card asks for the cascade, not for two files beside the cwd', () => {
    const src = stripComments(
      readFileSync(path.join(process.cwd(), 'src', 'cli', 'sub-commands', 'chat.ts'), 'utf-8')
    );
    // Anchored to the ASSIGNMENT, not to the old spelling: a gate that looks
    // for `statSync(path.join(cwd, name))` is satisfied by the same guess
    // written any other way, which is what a mutation sweep found.
    const line = src.split(String.fromCharCode(10)).find((l) => /const agentDocs\s*=/.test(l)) ?? '';
    expect(line, 'the card has no agentDocs at all').not.toBe('');
    expect(line, 'the card still guesses').toMatch(/describeAgentDocs\(/);
    expect(/statSync\(/.test(src), 'a statSync survives in this file').toBe(false);
  });
});
