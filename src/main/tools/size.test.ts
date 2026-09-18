import { describe, it, expect } from 'vitest';
import { allTools } from './registry';

/**
 * The tool definitions are the largest fixed block of every request — they
 * ship in the API's `tools` field on every single turn, so a paragraph added
 * to one description is a tax on all seventeen. This does not enforce a budget
 * (that would fight every honest improvement); it reports the number so a
 * change that doubles it is visible in the diff instead of only in the bill.
 */
describe('tool definition footprint', () => {
  it('reports the per-request cost of the tool list', () => {
    const json = JSON.stringify(allTools(undefined).map((t) => t.definition));
    const bytes = json.length;
    // ~4 chars/token is the standard rough conversion for English + JSON.
    const tokens = Math.round(bytes / 4);
    console.info(
      `[tools] ${allTools(undefined).length} definitions, ${(bytes / 1024).toFixed(1)} KB, ~${tokens} tokens/request`
    );
    // A ceiling loose enough to never argue with a real edit, tight enough to
    // catch a description that ran away or a tool list that quietly doubled.
    expect(bytes).toBeLessThan(20 * 1024);
  });
});
