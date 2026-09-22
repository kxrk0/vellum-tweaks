import { describe, it, expect } from 'vitest';
import { TOOL_ALIASES } from '../tool-aliases';
import { familyContract } from './families';

/**
 * The prompt must not call a name that works a name that fails.
 *
 * `<tool_names>` in the GENERIC family — the open-weights tier, the one that
 * reads instructions most literally — opened with "These common aliases FAIL:"
 * and then listed ten names. Measured 2026-09-22: every one of the ten is in
 * `TOOL_ALIASES` and resolves cleanly at `agent.ts`'s `executeTool`, including
 * `write_file`, which was ADDED to that map on 2026-09-13 after the archive
 * recorded a model losing a turn to `Unknown tool: write_file`. The harness
 * was fixed and the warning about it never was.
 *
 * That is a false statement handed to the model on every request to that
 * family, and the cost is not only the tokens: a model told that `Write`
 * fails, having just watched `Write` work, is being taught to distrust the
 * schema it is reading.
 *
 * The rule this holds going forward is the seam, not the wording: whatever
 * the prompt tells the model will fail must actually fail. Add an alias
 * without revisiting the prompt and this goes red.
 */

/** Names the prompt presents as failing — the lines under a "FAIL" claim. */
function namesClaimedToFail(prompt: string): string[] {
  const claim = /aliases FAIL:?([\s\S]*?)(?:\n\s*If you need|<\/tool_names>)/i.exec(prompt);
  if (!claim) return [];
  return [...claim[1]!.matchAll(/`([A-Za-z_][\w]*)`/g)].map((m) => m[1]!);
}

/** The claims that are not true: named as failing, resolved by the harness. */
function falseClaims(prompt: string): string[] {
  return namesClaimedToFail(prompt).filter((n) => TOOL_ALIASES[n] !== undefined);
}

describe('the prompt and the alias map agree', () => {
  const families = ['generic', 'openai', 'anthropic'] as const;

  for (const family of families) {
    it(`${family}: nothing it calls a failure is something the harness accepts`, () => {
      const prompt = familyContract(family, 'test-model', true).join('\n');
      expect(
        falseClaims(prompt),
        `the ${family} prompt says these fail, and executeTool resolves every one`
      ).toEqual([]);
    });
  }

  it('still tells the model to use the schema names and to reach for the shell', () => {
    // What was true in that block stays: the false claim is what goes, not the
    // instruction it was wrapped around.
    const prompt = familyContract('generic', 'test-model', true).join('\n');
    expect(prompt).toContain('exact snake_case names in the tool schema');
    expect(prompt).toContain('Never invent a tool name');
    expect(prompt).toContain('`execute_command` runs anything');
  });

  it('the extractor finds a claim when there is one, or this proves nothing', () => {
    // A gate whose parser silently returns [] passes on everything. This is
    // the one case where the answer must be non-empty.
    expect(
      namesClaimedToFail('These common aliases FAIL:\n- `Write`, `Read` → use x\nIf you need')
    ).toEqual(['Write', 'Read']);
  });

  /**
   * And the consult step, against input of its own.
   *
   * With the prompt corrected there are no claims left, so every case above
   * passes whether or not the alias map is ever read — a mutation sweep
   * found exactly that: replacing the filter with `[]` survived. The rule has
   * to be asked where it can still answer.
   */
  it('calls a claim false only when the harness really accepts the name', () => {
    const say = (name: string): string =>
      `These common aliases FAIL:\n- \`${name}\` → use \`write_to_file\`\nIf you need`;
    expect(falseClaims(say('Write')), 'Write resolves, so claiming it fails is false').toEqual([
      'Write',
    ]);
    expect(
      falseClaims(say('frobnicate_file')),
      'a name the harness really does reject may be named'
    ).toEqual([]);
  });
});
