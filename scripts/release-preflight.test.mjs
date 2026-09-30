import { describe, it, expect } from 'vitest';
import { preflightProblems } from './release-preflight.mjs';

const ok = {
  skipArchive: false,
  archiveToken: 'gho_x',
  signingKey: '/k/update-signing-key.pem',
  signingKeyExists: true,
  feedKey: '/k/vds',
  feedKeyExists: true,
  originProblem: null,
};

describe('release preflight', () => {
  it('passes a machine that has everything a release needs', () => {
    expect(preflightProblems(ok)).toEqual([]);
  });

  it('names every missing piece with its fix, before anything is built', () => {
    const problems = preflightProblems({
      ...ok,
      archiveToken: null,
      signingKeyExists: false,
      feedKeyExists: false,
      originProblem: "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/gh auth login/);
    expect(problems[1]).toMatch(/Never regenerate it/);
    expect(problems[2]).toMatch(/VELLUM_FEED_KEY/);
    expect(problems[3]).toMatch(/gh auth setup-git/);
  });

  it('does not ask for the archive when the release skips it on purpose', () => {
    expect(preflightProblems({ ...ok, skipArchive: true, archiveToken: null })).toEqual([]);
  });
});
