import { describe, it, expect } from 'vitest';
import type { GitConnection } from '@shared/types';
import { parseScopes, connectionGap, gitConnectionForPrompt } from './connection';

function conn(patch: Partial<GitConnection> = {}): GitConnection {
  return {
    gitAvailable: true,
    gitVersion: '2.45.1',
    identity: { name: 'Oguz', email: 'o@example.com' },
    isRepo: true,
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    remotes: [{ name: 'origin', url: 'https://github.com/u/r.git' }],
    github: { cliInstalled: true, login: 'u', tokenSource: 'gh', scopes: [] },
    ...patch
  };
}

describe('parseScopes', () => {
  it('reads the quoted list gh prints today', () => {
    const text = [
      'github.com',
      '  ✓ Logged in to github.com account u (keyring)',
      "  - Token scopes: 'gist', 'read:org', 'repo'"
    ].join('\n');
    expect(parseScopes(text)).toEqual(['gist', 'read:org', 'repo']);
  });

  it('reads the older unquoted shape', () => {
    expect(parseScopes('  - Token scopes: repo, workflow')).toEqual(['repo', 'workflow']);
  });

  it('returns nothing rather than guessing when the line is absent', () => {
    expect(parseScopes('✓ Logged in to github.com')).toEqual([]);
    expect(parseScopes('')).toEqual([]);
  });
});

describe('connectionGap', () => {
  it('names the missing binary before anything else — the rest cannot be probed without it', () => {
    expect(connectionGap(conn({ gitAvailable: false }))).toMatch(/not installed/);
  });

  it('names a missing identity, which is what actually refuses the commit', () => {
    expect(connectionGap(conn({ identity: { name: 'Oguz', email: null } }))).toMatch(/user\.email/);
  });

  it('names a missing remote before a missing credential — there is nothing to authenticate to', () => {
    expect(connectionGap(conn({ remotes: [] }))).toMatch(/no remote/);
  });

  it('names the GitHub sign-in only when a remote actually points at GitHub', () => {
    const github = { cliInstalled: true, login: null, tokenSource: null, scopes: [] } as const;
    expect(connectionGap(conn({ github }))).toMatch(/not signed in/);
    expect(
      connectionGap(
        conn({ github, remotes: [{ name: 'origin', url: 'https://gitlab.com/u/r.git' }] })
      )
    ).toBeNull();
  });

  it('is silent when everything is wired', () => {
    expect(connectionGap(conn())).toBeNull();
  });

  it('says nothing about remotes for a folder that is not a repository', () => {
    expect(connectionGap(conn({ isRepo: false, remotes: [] }))).toBeNull();
  });
});

/**
 * What the prompt's `## Git` section is built from.
 *
 * This mapping sat inline in `ipc/chat.ts`, so it had exactly one caller and
 * no test — the same shape `run-fold.mjs` and `code-search.ts` were lifted
 * out of for the same reason. The CLI needs the identical mapping, and a
 * second copy of it is the duplication two of this week's commits were spent
 * removing.
 */
describe('gitConnectionForPrompt', () => {
  const base = {
    gitAvailable: true,
    gitVersion: '2.54.0',
    identity: { name: 'k', email: 'k@example.com' },
    isRepo: true,
    branch: 'main',
    upstream: 'origin/main',
    ahead: 2,
    behind: 0,
    remotes: [{ name: 'origin', url: 'https://github.com/o/r.git' }],
    github: { cliInstalled: true, login: 'kxrk0', tokenSource: 'gh' as const, scopes: ['repo'] },
  };

  it('carries the branch, the gap, the remotes and who is signed in', () => {
    const out = gitConnectionForPrompt(base as never);
    expect(out).toEqual({
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 0,
      remotes: ['origin https://github.com/o/r.git'],
      login: 'kxrk0',
      gap: null,
    });
  });

  it('says nothing at all for a folder that is not a repository', () => {
    // Not an empty section — absent. A `## Git` heading over nothing is
    // worse than no heading.
    expect(gitConnectionForPrompt({ ...base, isRepo: false } as never)).toBeUndefined();
    expect(gitConnectionForPrompt(null)).toBeUndefined();
  });

  it('carries the ONE blocking fact, which is the part that saves a turn', () => {
    const out = gitConnectionForPrompt({
      ...base,
      github: { cliInstalled: true, login: null, tokenSource: null, scopes: [] },
    } as never);
    expect(out?.gap).toMatch(/not signed in/i);
  });
});
