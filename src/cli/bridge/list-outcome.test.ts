import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { listFailureNotice, listed, listFailed } from './list-outcome';

/**
 * `(no memory entries)` and "I could not look" were the same line.
 *
 * `vellum doctor` was fixed for exactly this on 2026-09-22: both headless
 * loaders caught everything and returned a zeroed summary, so `mcp 0/0
 * connected` meant either "nothing configured" or "the loader threw". The
 * REPL's own list commands were never touched, and they make the stronger
 * claim — a count is a number to squint at, `(no recipes)` is a sentence.
 *
 *   /memory      → `(no memory entries)`   from `catch { return [] }`
 *   /recipes     → `(no recipes)`          from `catch { return [] }`
 *   /agents-list → the empty roster        from `catch { return [] }`
 *   /skills      → `(no skills loaded)`    from `skillLoader?.list() ?? []`
 *
 * The last one is not an exception at all: a loader that was never built
 * answers the same as a project with no skills — which is the bug
 * `vellum chat` shipped with until 2026-09-19 and the one `vellum doctor`
 * now has a line for. On a host with no Settings panel to go and look at,
 * the command IS the surface.
 */

describe('listFailureNotice', () => {
  it('says what could not be looked at, and why', () => {
    const line = listFailureNotice('memory entries', 'EACCES: permission denied');
    expect(line).toContain('memory entries');
    expect(line).toContain('could not be read');
    expect(line).toContain('EACCES');
  });

  it('takes the sentence, not the stack', () => {
    const line = listFailureNotice('recipes', 'Unexpected token }\n    at JSON.parse (<anonymous>)');
    expect(line).toContain('Unexpected token }');
    expect(line).not.toContain('at JSON.parse');
  });

  it('never answers with nothing, which would read as no reason at all', () => {
    expect(listFailureNotice('skills', '')).toContain('unknown error');
  });

  it('and is visibly not the empty case', () => {
    // The whole point: a reader must not mistake it for `(no recipes)`.
    expect(listFailureNotice('recipes', 'boom')).not.toMatch(/^\(no /);
  });
});

describe('listed / listFailed', () => {
  it('a list that was read carries no failure, empty or not', () => {
    expect(listed([])).toEqual({ items: [], failure: null });
    expect(listed([1, 2])).toEqual({ items: [1, 2], failure: null });
  });

  it('a failure takes its message FROM the error', () => {
    expect(listFailed(new Error('EACCES: permission denied')).failure).toBe(
      'EACCES: permission denied'
    );
  });

  it('and reads whatever was thrown when it was not an Error', () => {
    // A store that rejects with a string is still a store that did not answer.
    expect(listFailed('disk gone').failure).toBe('disk gone');
  });

  it('and its items are empty because nobody looked, which is the whole point', () => {
    expect(listFailed(new Error('x')).items).toEqual([]);
  });
});

describe('every list the REPL prints can say it could not look', () => {
  const read = (rel: string) =>
    stripComments(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'));

  const bridge = () => read('bridge/agent-bridge.ts');

  for (const method of ['listMemory', 'listRecipes', 'listCustomAgents', 'listSkills']) {
    it(`${method} answers with both outcomes, not one`, () => {
      const src = bridge();
      const at = src.indexOf(`    ${method}:`);
      expect(at, method).toBeGreaterThan(-1);
      // Bounded by the method's own closing, not by a character count — a
      // fixed window runs into the next method and reads its returns as this
      // one's, which is how the first version of this gate failed on a body
      // that was already correct.
      const body = src.slice(at, src.indexOf('\n    },', at));
      // Both branches, by name. A method that only ever calls `listed` has
      // the new type and the old behaviour.
      expect(body, method).toMatch(/\blisted\(/);
      expect(body, method).toMatch(/\blistFailed\(/);
      // And the bare empty answer is gone from it.
      expect(body, method).not.toMatch(/return \[\];/);
      // Every CATCH reaches the failure branch. Naming `listFailed` anywhere
      // in the body is not enough — a method whose absent-store branch
      // reports it and whose catch answers `listed([])` is the original bug
      // wearing the new type.
      for (const m of body.matchAll(/\bcatch\b[\s\S]{0,120}?\breturn\b[^;]*;/g)) {
        expect(m[0], `${method}: a catch that does not report`).toMatch(/listFailed\(/);
      }
    });
  }

  it('and the declared return type says so, not just the implementation', () => {
    const src = bridge();
    for (const m of ['listMemory', 'listRecipes', 'listCustomAgents', 'listSkills']) {
      expect(src, m).toMatch(new RegExp(`${m}\\([^)]*\\):\\s*(Promise<)?ListOutcome<`));
    }
  });

  it('and the commands print the reason instead of the empty line', () => {
    const src = read('bridge/cli-slash-commands.ts');
    // Three definitive claims that used to be produced by a swallowed throw.
    for (const claim of ['(no memory entries)', '(no recipes)', '(no skills loaded)']) {
      const at = src.indexOf(claim);
      expect(at, claim).toBeGreaterThan(-1);
      // The failure branch must come FIRST — an empty list plus a failure is
      // still a failure, and reporting the count is how the doctor read a
      // machine as clean.
      const before = src.slice(Math.max(0, at - 700), at);
      expect(before, claim).toMatch(/listFailureNotice\(/);
    }
  });
});
