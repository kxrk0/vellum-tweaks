import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { readBrainForTurn } from './read-for-turn';
import { buildSystemPrompt } from '../agent/prompts/system';
import { MODES } from '../agent/modes';

/**
 * The project map goes into the CACHEABLE half of the system prompt, and the
 * prompt tells the model to use it to narrow a search. Nothing said when it was
 * derived.
 *
 * That matters because the map is a snapshot of the import graph, and the only
 * thing that keeps the brain fresh — `refresh-touched` — re-anchors the CLAIMS
 * of files a turn WROTE. It does not notice a subsystem nobody touched. So a
 * map built before a directory existed stays silent about that directory
 * forever, and silence reads exactly like "it isn't there". Measured on this
 * repository the day this was written: map generated 2026-09-15, 69 commits
 * since.
 *
 * The fix is the date, not an age in days: an age changes every midnight and
 * takes the whole cacheable prefix with it, while a model can subtract a date
 * from today by itself.
 */
async function brainWith(frontmatter: string, body: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-brain-'));
  const dir = path.join(root, '.vellum', 'brain');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'map.md'), `---\n${frontmatter}\n---\n\n${body}\n`);
  return root;
}

describe('the map carries the day it was derived', () => {
  it('reads generatedAt back as a plain date', async () => {
    const root = await brainWith(
      'section: map\ngeneratedAt: 1789453974150\nmodel: null',
      '- src/main/agent — 50 files · entry modes.ts'
    );
    const brain = await readBrainForTurn(root, [], '');
    expect(brain.map).toContain('src/main/agent');
    expect(brain.mapGeneratedOn).toBe(new Date(1789453974150).toISOString().slice(0, 10));
  });

  it('says nothing when the timestamp is missing or nonsense', async () => {
    // Inventing a date would be worse than none: the model would weigh it.
    for (const fm of ['section: map\nmodel: null', 'section: map\ngeneratedAt: 0\nmodel: null']) {
      const root = await brainWith(fm, '- src/main/agent — 50 files');
      expect((await readBrainForTurn(root, [], '')).mapGeneratedOn).toBeUndefined();
    }
  });

  it('says nothing when there is no brain at all', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-nobrain-'));
    const brain = await readBrainForTurn(root, [], '');
    expect(brain.map).toBeUndefined();
    expect(brain.mapGeneratedOn).toBeUndefined();
  });
});

describe('the prompt states it, and states what it means', () => {
  const base = { mode: MODES.agent, workspaceRoot: '/repo' } as const;

  it('names the date and says absence is not evidence', () => {
    const p = buildSystemPrompt({
      ...base,
      brainMap: '- src/main/agent — 50 files',
      brainMapGeneratedOn: '2026-09-15',
    });
    expect(p).toContain('Derived on 2026-09-15');
    // The sentence the model needs: a missing directory may simply be newer
    // than the map.
    expect(p).toMatch(/absence here is not evidence/);
  });

  it('adds nothing when the date is unknown', () => {
    const p = buildSystemPrompt({ ...base, brainMap: '- src/main/agent — 50 files' });
    expect(p).toContain('src/main/agent');
    expect(p).not.toMatch(/Derived on/);
  });

  it('is a date, so the prefix does not move at midnight', () => {
    // The cacheable half must be byte-identical for the life of a session;
    // an age in days would not be.
    const a = buildSystemPrompt({ ...base, brainMap: 'x', brainMapGeneratedOn: '2026-09-15' });
    const b = buildSystemPrompt({ ...base, brainMap: 'x', brainMapGeneratedOn: '2026-09-15' });
    expect(a).toBe(b);
    expect(a).not.toMatch(/\bdays? ago\b/);
  });
});
