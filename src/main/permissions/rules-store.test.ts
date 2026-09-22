import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

let userData: string;

vi.mock('electron', () => ({
  app: { getPath: () => userDataForTest() },
}));

/** The mock is hoisted above `beforeEach`, so it reads the path lazily. */
function userDataForTest(): string {
  return userData;
}

const { PermissionRulesStore } = await import('./rules-store');

/**
 * A deny the user wrote, and a project file that tries to undo it.
 *
 * `PermissionRulesStore` keeps two tiers — `userData/permissions.json` is the
 * user's own, `.vellum/permissions.json` travels with the repository — and
 * the rule between them is stated in the store's own comment: a global deny
 * must not be overridable by a workspace allow, because a project file should
 * not be able to re-enable something the user blocked at the user level.
 *
 * It had no test. `permission-engine.test.ts` covers the tier ABOVE it and
 * stubs this one with a ready-made `matched` result, so nothing anywhere
 * exercised the precedence. The implementation scans every deny across both
 * tiers before it looks at any allow, and the obvious tidy-up — one loop per
 * tier, effect decided inside — reverses that silently. These are the
 * assertions that would notice.
 *
 * The shell arg is the form `shellRuleArgs` produces — the first two tokens
 * joined by a colon, `rm:-rf` — not the command line. A first draft of this
 * test passed `rm -rf /` and read as a missing deny; the comment above
 * `patternToRegex` says the same thing about the space form.
 */

let store: InstanceType<typeof PermissionRulesStore>;
let workspace: string;

beforeEach(async () => {
  userData = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-perm-user-'));
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-perm-ws-'));
  store = new PermissionRulesStore();
});

afterEach(async () => {
  await fs.rm(userData, { recursive: true, force: true });
  await fs.rm(workspace, { recursive: true, force: true });
});

async function seed(
  tier: 'global' | 'workspace',
  rules: Array<{ pattern: string; effect: 'allow' | 'deny' }>
): Promise<void> {
  if (tier === 'global') {
    await fs.writeFile(
      path.join(userData, 'permissions.json'),
      JSON.stringify({ rules }),
      'utf-8'
    );
    await store.loadGlobal();
    return;
  }
  await fs.mkdir(path.join(workspace, '.vellum'), { recursive: true });
  await fs.writeFile(
    path.join(workspace, '.vellum', 'permissions.json'),
    JSON.stringify({ rules }),
    'utf-8'
  );
  await store.loadWorkspace(workspace);
}

describe('a deny outranks an allow in either tier', () => {
  it('a project file cannot re-enable what the user blocked', () => {
    return (async () => {
      await seed('global', [{ pattern: 'Bash(rm:*)', effect: 'deny' }]);
      await seed('workspace', [{ pattern: 'Bash(rm:*)', effect: 'allow' }]);

      const d = store.resolve('Bash', 'rm:-rf');
      expect(d.effect, 'a workspace allow overrode a user deny').toBe('deny');
      expect(d.matched?.source).toBe('global');
    })();
  });

  it('and the reverse: a workspace deny beats a global allow', async () => {
    await seed('global', [{ pattern: 'Bash(*)', effect: 'allow' }]);
    await seed('workspace', [{ pattern: 'Bash(curl:*)', effect: 'deny' }]);

    expect(store.resolve('Bash', 'curl:http://x').effect).toBe('deny');
    // Everything the workspace did not deny still runs under the global allow.
    expect(store.resolve('Bash', 'ls').effect).toBe('allow');
  });

  it('with no deny anywhere, the workspace allow is the one that answers', async () => {
    await seed('global', [{ pattern: 'Read(*)', effect: 'allow' }]);
    await seed('workspace', [{ pattern: 'Read(*)', effect: 'allow' }]);

    expect(store.resolve('Read', 'a.ts').matched?.source).toBe('workspace');
  });

  it('says nothing about a tool no rule names', async () => {
    await seed('global', [{ pattern: 'Bash(rm:*)', effect: 'deny' }]);
    expect(store.resolve('Read', 'a.ts').effect).toBeNull();
  });

  it('a malformed rules file leaves the tier empty rather than throwing', async () => {
    await fs.writeFile(path.join(userData, 'permissions.json'), '{ not json', 'utf-8');
    await store.loadGlobal();
    expect(store.getRuleSet().global).toEqual([]);
  });

  it('tags every rule with the tier it came from', async () => {
    await seed('global', [{ pattern: 'Bash(*)', effect: 'deny' }]);
    await seed('workspace', [{ pattern: 'Read(*)', effect: 'allow' }]);

    const set = store.getRuleSet();
    expect(set.global.every((r) => r.source === 'global')).toBe(true);
    expect(set.workspace.every((r) => r.source === 'workspace')).toBe(true);
  });
});

/**
 * Which of the four things happened when the file was read.
 *
 * `readFile` was one `try` around all of it, answering `[]` every time: the
 * file is absent, the JSON has a trailing comma, the mode bits say no,
 * `data.rules` is not an array. Only the first of those is "no rules" — and
 * the rules in question are DENIES, so the other three silently ran the calls
 * the user had written a rule to stop.
 */
describe('a file that could not be read is not a file with no rules', () => {
  const globalFile = () => path.join(userData, 'permissions.json');
  const wsFile = () => path.join(workspace, '.vellum', 'permissions.json');

  it('no file at all is the ordinary case, and not a failure', async () => {
    await store.loadGlobal();
    await store.loadWorkspace(workspace);
    const set = store.getRuleSet();
    expect(set.health.global).toEqual({ failure: null, skipped: 0 });
    expect(set.health.workspace).toEqual({ failure: null, skipped: 0 });
  });

  it('but a malformed one says so, on the tier it belongs to', async () => {
    await fs.writeFile(globalFile(), '{ "rules": [ {"pattern":"x","effect":"deny"}, ] }', 'utf-8');
    await store.loadGlobal();
    const set = store.getRuleSet();
    expect(set.global).toEqual([]);
    expect(set.health.global.failure).toBeTruthy();
    // And the other tier is untouched by it.
    expect(set.health.workspace.failure).toBeNull();
  });

  it('and a file it cannot open at all is a failure too, not an absence', async () => {
    // A directory where a file belongs: `readFile` throws EISDIR/EPERM, which
    // is not ENOENT and must not be read as "nothing configured".
    await fs.mkdir(path.join(workspace, '.vellum'), { recursive: true });
    await fs.mkdir(wsFile(), { recursive: true });
    await store.loadWorkspace(workspace);
    expect(store.getRuleSet().health.workspace.failure).toBeTruthy();
  });

  it('one unusable entry costs one entry, and the denies around it survive', async () => {
    await fs.writeFile(
      globalFile(),
      JSON.stringify({
        rules: [
          { pattern: 'Bash(rm:*)', effect: 'deny' },
          { pattern: 'Read(*)', effect: 'alow' },
        ],
      }),
      'utf-8'
    );
    await store.loadGlobal();
    const set = store.getRuleSet();
    expect(set.global.map((r) => r.pattern)).toEqual(['Bash(rm:*)']);
    expect(set.health.global).toEqual({ failure: null, skipped: 1 });
    // The point of keeping it: the deny still denies.
    expect(store.resolve('Bash', 'rm:-rf').effect).toBe('deny');
  });

  it('and saving a tier clears what the last bad read said about it', async () => {
    await fs.writeFile(globalFile(), 'not json', 'utf-8');
    await store.loadGlobal();
    expect(store.getRuleSet().health.global.failure).toBeTruthy();
    await store.saveGlobal([{ pattern: 'Read(*)', effect: 'allow' }]);
    expect(store.getRuleSet().health.global).toEqual({ failure: null, skipped: 0 });
  });
});
