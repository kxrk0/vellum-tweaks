import { describe, it, expect } from 'vitest';
import { buildPrReviewPrompt } from '@shared/pr-review-brief';
import { getAllTools } from './registry';

/**
 * The review brief names tools, and a tool it names must exist.
 *
 * It lived in the renderer, out of reach of `retired-names.test.ts` (which
 * reads `src/main/tools`), and for as long as it did it told the model to call
 * `gh_pr_view`, `gh_pr_diff` and `gh_pr_review` — three names that had not been
 * in the registry since the tool surface became seventeen.
 */

/** A backticked snake_case word: the shape a tool name takes in prose. */
const TOOL_SHAPED = /`([a-z]+(?:_[a-z]+)+)`/g;

function namedTools(text: string): string[] {
  return [...text.matchAll(TOOL_SHAPED)].map((m) => m[1]!);
}

describe('the pull-request review brief', () => {
  const registered = new Set(getAllTools().map((t) => t.definition.name));

  it('names only tools the registry has', () => {
    const named = namedTools(buildPrReviewPrompt(42));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !registered.has(n))).toEqual([]);
  });

  it('would have caught the brief that shipped', () => {
    const shipped =
      '1. Fetch context: `gh_pr_view` for the title/description, `gh_pr_diff` for the full diff.\n' +
      '5. Only if confirmed, call `gh_pr_review` with the verdict.';
    expect(namedTools(shipped).filter((n) => !registered.has(n))).toEqual([
      'gh_pr_view',
      'gh_pr_diff',
      'gh_pr_review',
    ]);
  });

  it('carries the pull request it was asked about into every command', () => {
    const brief = buildPrReviewPrompt(1234);
    expect(brief).toContain('gh pr view 1234');
    expect(brief).toContain('gh pr diff 1234');
    expect(brief).toContain('pull/1234/head');
    expect(brief).toContain('gh pr review 1234');
  });
});
