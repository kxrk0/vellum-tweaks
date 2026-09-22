import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { NON_CLI_TOOL_NAMES, cliTools } from './cli-tools';

const CLI = path.resolve(__dirname, '..');
const read = (rel: string): string =>
  stripComments(fs.readFileSync(path.join(CLI, rel), 'utf8'));

const named = (names: string[]): Array<{ definition: { name: string } }> =>
  names.map((name) => ({ definition: { name } }));
const namesOf = (ts: Array<{ definition: { name: string } }>): string[] =>
  ts.map((t) => t.definition.name);

describe('cliTools', () => {
  it('drops every tool that cannot work in a terminal', () => {
    const kept = cliTools(named(['read_file', 'take_screenshot', 'browser', 'search_code']), {
      sessions: true,
    });
    expect(namesOf(kept)).toEqual(['read_file']);
  });

  it('keeps sessions where a control exists, and drops it where none does', () => {
    const all = named(['read_file', 'sessions']);
    expect(namesOf(cliTools(all, { sessions: true }))).toEqual(['read_file', 'sessions']);
    expect(namesOf(cliTools(all, { sessions: false }))).toEqual(['read_file']);
  });

  it('keeps the order the registry gave, which is the order the model reads', () => {
    const kept = cliTools(named(['a', 'browser', 'b', 'take_screenshot', 'c']), {
      sessions: true,
    });
    expect(namesOf(kept)).toEqual(['a', 'b', 'c']);
  });

  it('names the retired browser_* spellings, so an archived transcript filters as it did', () => {
    for (const n of ['browser_navigate', 'browser_screenshot', 'browser_click']) {
      expect(NON_CLI_TOOL_NAMES.has(n)).toBe(true);
    }
  });
});

describe('both CLI paths go through the one list', () => {
  /**
   * They did not, and the comment saying they did is what hid it.
   *
   * `agent-bridge.ts` held `NON_CLI_TOOL_NAMES` — eleven names — while
   * `task.ts` filtered ONE by hand under "Same exclusion as the REPL". So
   * `vellum task` offered `take_screenshot` and `browser` on every request.
   *
   * Measured on the real registry 2026-09-22: agent mode is 17 tools and
   * 14,289 characters (~3,572 tokens); those two are 2,161 characters
   * (~540 tokens), 15.1% of the surface, against the 653 (~163) that got
   * `search_code` excluded — 3.3x the cost of the exclusion the comment
   * cited. And neither can work: probed under the CLI's own electron stub,
   * `browser` answers a refusal that sends the model to `take_screenshot`,
   * and `take_screenshot` fails with `win.webContents.once is not a
   * function`, carrying no `errorKind` — which reads as `fault` downstream
   * and counts a structurally impossible tool against the reliability hint
   * the system prompt shows.
   */
  it('and neither keeps a hand-rolled filter of its own', () => {
    for (const rel of ['bridge/agent-bridge.ts', 'sub-commands/task.ts']) {
      const src = read(rel);
      expect(src, `${rel} does not use the shared list`).toMatch(/\bcliTools\(/);
      // A second copy of the rule is how only one of them ever gets fixed.
      expect(src, `${rel} still filters tool names by hand`).not.toMatch(
        /definition\.name !== '[a-z_]+'/
      );
    }
  });

  it('and the list itself lives in one file', () => {
    const owner = read('bridge/cli-tools.ts');
    expect(owner).toMatch(/NON_CLI_TOOL_NAMES/);
    for (const rel of ['bridge/agent-bridge.ts', 'sub-commands/task.ts']) {
      expect(read(rel), `${rel} declares its own set`).not.toMatch(
        /const NON_CLI_TOOL_NAMES\s*=/
      );
    }
  });
});
