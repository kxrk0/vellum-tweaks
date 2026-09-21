import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { planTrust } from './trust';
import { canonicalizeTrustRoot } from '../../main/core/workspace-trust';
import { stripComments } from '@shared/strip-comments';

/**
 * The CLI had no way to grant workspace trust. Nothing in `src/cli` wrote
 * `trusted-workspaces.json`, so every CLI workspace was untrusted forever and
 * a repository's own `.vellum/skills` were permanently inert — a gate that can
 * only ever say no is a feature removed, not a feature guarded.
 *
 * The gate itself is load-bearing here and that was checked rather than
 * assumed: a skill's `!`-blocks run through `execSync` inside
 * `SkillLoader.resolve`, BELOW the PermissionEngine every CLI host builds, so
 * a repo-authored block is the one shell path with nothing in front of it —
 * not the danger gate, not the approval prompt.
 */

// Deliberately NOT process.cwd(): a relative path resolved against the cwd
// and one resolved against `--workspace` agree only when they are the same
// directory, which is exactly the mutant a cwd fixture cannot see.
const WS = path.join(process.cwd(), '..', 'elsewhere-ws');
const HERE = canonicalizeTrustRoot(WS);
const always = (): boolean => true;
const never = (): boolean => false;

describe('planTrust', () => {
  it('refuses an action it does not know, and names the ones it does', () => {
    const out = planTrust('enable', [], WS, [], always);
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toMatch(/list \| add \| remove/);
  });

  it('grants the folder the user is standing in when no path is given', () => {
    const out = planTrust('add', [], WS, [], always);
    expect(out).toEqual({ kind: 'granted', root: HERE });
  });

  it('resolves a relative path against that folder, not the cwd', () => {
    const out = planTrust('add', ['sub'], WS, [], always);
    expect(out.kind === 'granted' && out.root).toBe(
      canonicalizeTrustRoot(path.join(WS, 'sub'))
    );
    expect(out.kind === 'granted' && out.root).not.toBe(
      canonicalizeTrustRoot(path.join(process.cwd(), 'sub'))
    );
  });

  it('treats a blank argument as this folder', () => {
    // A shell can hand over an empty or whitespace argument; resolving that
    // literally records a path with a space in it that nothing matches.
    expect(planTrust('add', ['   '], WS, [], always)).toEqual({ kind: 'granted', root: HERE });
    expect(planTrust('add', [''], WS, [], always)).toEqual({ kind: 'granted', root: HERE });
  });

  it('refuses a path that is not there', () => {
    // Trusting a folder that does not exist records an entry nothing can ever
    // match — the silent no-op this command exists to replace.
    const out = planTrust('add', ['nope'], WS, [], never);
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toContain('does not exist');
  });

  it('is idempotent in both directions, and says which', () => {
    expect(planTrust('add', [], WS, [HERE], always)).toEqual({
      kind: 'already-trusted',
      root: HERE
    });
    expect(planTrust('remove', [], WS, [], always)).toEqual({
      kind: 'already-untrusted',
      root: HERE
    });
    expect(planTrust('remove', [], WS, [HERE], always)).toEqual({
      kind: 'revoked',
      root: HERE
    });
  });

  it('canonicalises before comparing, so `.` and `..` are the same entry', () => {
    const viaDots = planTrust('add', [path.join('sub', '..')], WS, [HERE], always);
    expect(viaDots.kind).toBe('already-trusted');
  });
});

describe('the listing answers about the folder you are in', () => {
  it('marks it when it is trusted', () => {
    const out = planTrust('list', [], WS, [HERE], always);
    expect(out.kind === 'list' && out.lines).toEqual([`${HERE}  (this workspace)`]);
  });

  it('says so when it is NOT, rather than leaving a gap', () => {
    // A list that simply omits the current folder reads as a complete answer
    // about somebody else's folders. The question being asked is about this
    // one.
    const other = canonicalizeTrustRoot(path.join(WS, '..', 'elsewhere'));
    const out = planTrust('list', [], WS, [other], always);
    expect(out.kind === 'list' && out.lines).toEqual([
      other,
      `${HERE}  (this workspace — NOT trusted)`
    ]);
  });
});

describe('the command is reachable', () => {
  it('is registered on the router and given the workspace', () => {
    // planTrust is pure, so every case above passes on a CLI that never wires
    // it up — which is the shape of every disconnected wire in this codebase.
    const src = stripComments(
      fs.readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8')
    )
      .split('\r\n')
      .join('\n');

    expect(src).toContain("from './sub-commands/trust'");
    expect(src).toMatch(/\.command\(\s*\n?\s*'trust \[action\] \[path\]'/);
    // The workspace has to be the one --workspace names, or `vellum trust add`
    // trusts the directory the command happened to be launched from.
    expect(src).toMatch(/runTrust\(\{[\s\S]{0,240}?workspace:\s*\(options\['workspace'\]/);
  });

  it('and both write outcomes actually reach the store', () => {
    // planTrust is a decision. A command that decides correctly and writes
    // nothing looks identical from every case above.
    const src = stripComments(fs.readFileSync(path.join(__dirname, 'trust.ts'), 'utf8'))
      .split('\r\n')
      .join('\n');

    expect(src).toMatch(/case 'granted':[\s\S]{0,160}?setWorkspaceTrusted\(outcome\.root, true\)/);
    expect(src).toMatch(/case 'revoked':[\s\S]{0,160}?setWorkspaceTrusted\(outcome\.root, false\)/);
  });

  it('and the skill notice names it, since that is where a user meets the gate', () => {
    const notice = stripComments(
      fs.readFileSync(
        path.join(__dirname, '..', '..', 'main', 'skills', 'trust-notice.ts'),
        'utf8'
      )
    );
    expect(notice).toContain('vellum trust add');
  });
});
