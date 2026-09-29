import { describe, it, expect } from 'vitest';
import { buildCiFixPrompt, buildPrAutoReviewPrompt, buildPrMentionPrompt, buildPrReviewPrompt, buildPrFixPrompt, buildLocalReviewPrompt, isReviewableRef, REVIEW_RULES_PATH } from '@shared/pr-review-brief';
import { buildConflictResolvePrompt } from '@shared/merge-conflict-brief';
import { buildTaskFixPrompt } from '@shared/task-fix-brief';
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

  it('holds the unattended briefs to the same registry', () => {
    const named = [
      buildPrAutoReviewPrompt(42),
      buildPrMentionPrompt(42, 'split the test file'),
      buildConflictResolvePrompt('main', ['src/a.ts']),
      buildTaskFixPrompt({ status: 'fail', stage: 'tests', errorCount: 1 }, undefined)!,
    ].flatMap(namedTools);
    expect(named).toContain('attempt_completion');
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

describe('the review brief and the project\'s own review rules', () => {
  it('reads them first and offers to add a finding that will recur, with the user\'s yes', () => {
    const brief = buildPrReviewPrompt(7);
    expect(brief).toContain(REVIEW_RULES_PATH);
    expect(brief).toMatch(/only if the user says yes/i);
  });

  it('points at the fix, by the pull request it reviewed', () => {
    expect(buildPrReviewPrompt(7)).toContain('/fix-pr 7');
  });
});

describe('the pull-request fix brief', () => {
  const registered = new Set(getAllTools().map((t) => t.definition.name));
  const findings = 'src/loader.ts:12 — [major] config read twice — cache it';

  it('names only tools the registry has, with a review and without one', () => {
    for (const brief of [buildPrFixPrompt(7, findings), buildPrFixPrompt(7, null)]) {
      const named = namedTools(brief);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((n) => !registered.has(n))).toEqual([]);
    }
  });

  it('carries the review the user read, or reviews first when there is none', () => {
    expect(buildPrFixPrompt(7, findings)).toContain(findings);
    const blind = buildPrFixPrompt(7, null);
    expect(blind).toContain('gh pr diff 7');
    expect(blind).not.toContain('<review>');
  });

  it('commits, and leaves pushing to the user', () => {
    const brief = buildPrFixPrompt(7, findings);
    expect(brief).toContain('git commit');
    expect(brief).toMatch(/Do not push/);
  });
});

describe('the red-CI fix brief', () => {
  const registered = new Set(getAllTools().map((t) => t.definition.name));

  it('names only tools the registry has, and titles the task by its PR', () => {
    const brief = buildCiFixPrompt(7);
    expect(brief.split('\n')[0]).toBe('Fix the failing CI checks on pull request #7.');
    expect(namedTools(brief).filter((n) => !registered.has(n))).toEqual([]);
  });

  it('fixes the cause rather than the check, commits, and leaves pushing to the user', () => {
    const brief = buildCiFixPrompt(7);
    expect(brief).toMatch(/never the check/);
    expect(brief).toContain('git commit');
    expect(brief).toMatch(/Do not push/);
    // Without the logs block the model is told where they are.
    expect(brief).toContain('gh run view --job');
  });
});

describe('the local review brief', () => {
  const registered = new Set(getAllTools().map((t) => t.definition.name));

  it('names only tools the registry has, for either scope', () => {
    for (const brief of [buildLocalReviewPrompt(null), buildLocalReviewPrompt('main')]) {
      const named = namedTools(brief);
      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((n) => !registered.has(n))).toEqual([]);
    }
  });

  it('reviews the uncommitted tree with no ref, the branch since the ref with one', () => {
    const tree = buildLocalReviewPrompt(null);
    expect(tree).toContain('git diff HEAD');
    expect(tree).toContain('??');
    const branch = buildLocalReviewPrompt('origin/main');
    expect(branch).toContain('git diff origin/main...HEAD');
    expect(branch).toContain('git log --oneline origin/main..HEAD');
  });

  it('changes nothing until the user says to fix', () => {
    const brief = buildLocalReviewPrompt(null);
    expect(brief).toMatch(/Change nothing while reviewing/);
    expect(brief).toMatch(/Fix nothing until they ask/);
    expect(brief).toContain(REVIEW_RULES_PATH);
  });

  it('refuses a ref that would carry a second command into the shell', () => {
    for (const bad of ['main; rm -rf ~', 'main && curl x', '$(id)', '`id`', '-p', 'a..b', 'x y']) {
      expect(isReviewableRef(bad), bad).toBe(false);
      expect(() => buildLocalReviewPrompt(bad)).toThrow(/not a git ref/);
    }
    for (const ok of ['main', 'origin/main', 'v1.2.0', 'HEAD~3', 'a1b2c3d', 'feature/x-y_z', 'HEAD^']) {
      expect(isReviewableRef(ok), ok).toBe(true);
    }
  });
});

describe('both review briefs close with the block the chat draws as a list', () => {
  it('tags it findings, and a pull request with its number', () => {
    expect(buildLocalReviewPrompt(null)).toContain('`findings`');
    expect(buildLocalReviewPrompt(null)).toContain('[blocker|major|minor] file:line — issue — suggested fix');
    expect(buildPrReviewPrompt(42)).toContain('`findings pr=42`');
  });
});

describe('the local review brief in the repositories people actually open', () => {
  it('says what to do in a repository with no commits yet', () => {
    expect(buildLocalReviewPrompt(null)).toMatch(/no commits yet/);
  });

  it('checks the ref exists before diffing against it', () => {
    const brief = buildLocalReviewPrompt('a');
    expect(brief).toContain('git rev-parse --verify a');
    expect(brief.indexOf('git rev-parse --verify a')).toBeLessThan(brief.indexOf('git diff a...HEAD'));
  });
});
