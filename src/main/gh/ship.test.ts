import { describe, it, expect, vi } from 'vitest';
import { shipChanges, resolveDefaultBranch, ShipPartialError, type ShipGit, type ShipGh, type ShipStatus } from './ship';

const status = (over: Partial<ShipStatus> = {}): ShipStatus => ({
  current: 'feature-x',
  staged: [],
  created: [],
  renamed: [],
  deleted: [],
  modified: ['src/a.ts'],
  not_added: [],
  ...over
});

interface Calls {
  add: string[];
  reset: number;
  commit: string[];
  push: Array<[string, string]>;
  checkout: string[];
  raw: string[][];
  create: Array<{ title: string; body: string; base?: string; draft?: boolean }>;
}

function fakes(
  over: {
    st?: ShipStatus;
    diff?: string;
    raw?: (args: string[]) => string;
    remotes?: Array<{ name: string }>;
    createThrows?: Error;
  } = {}
): { git: ShipGit; gh: ShipGh; calls: Calls } {
  const calls: Calls = { add: [], reset: 0, commit: [], push: [], checkout: [], raw: [], create: [] };
  const git: ShipGit = {
    status: async () => over.st ?? status(),
    add: async (what) => {
      calls.add.push(what);
    },
    reset: async () => {
      calls.reset += 1;
    },
    diff: async () => over.diff ?? 'diff --git a/src/a.ts b/src/a.ts\n+const x = 1;\n',
    commit: async (m) => {
      calls.commit.push(m);
      return { commit: 'abc1234' };
    },
    raw: async (args) => {
      calls.raw.push(args);
      return over.raw ? over.raw(args) : '';
    },
    push: async (remote, branch) => {
      calls.push.push([remote, branch]);
    },
    checkoutLocalBranch: async (name) => {
      calls.checkout.push(name);
    },
    getRemotes: async () => over.remotes ?? [{ name: 'origin' }]
  };
  const gh: ShipGh = {
    create: async (opts) => {
      calls.create.push(opts);
      if (over.createThrows) throw over.createThrows;
      return { url: 'https://github.com/o/r/pull/7', number: 7 };
    }
  };
  return { git, gh, calls };
}

describe('resolving the branch to target', () => {
  it('asks the remote rather than guessing', async () => {
    const { git } = fakes({ raw: (a) => (a[0] === 'symbolic-ref' ? 'origin/develop\n' : '') });
    expect(await resolveDefaultBranch(git)).toBe('develop');
  });

  it('falls back to main or master when origin/HEAD is absent', async () => {
    const { git } = fakes({
      raw: (a) => {
        if (a[0] === 'symbolic-ref') throw new Error('not a symbolic ref');
        return '  master\n';
      }
    });
    expect(await resolveDefaultBranch(git)).toBe('master');
  });

  it('says it does not know rather than naming a branch that is not there', async () => {
    const { git } = fakes({
      raw: (a) => {
        if (a[0] === 'symbolic-ref') throw new Error('nope');
        return '  trunk\n';
      }
    });
    expect(await resolveDefaultBranch(git)).toBeNull();
  });
});

describe('what ship refuses, and when', () => {
  it('refuses a detached HEAD instead of pushing to a branch called main', async () => {
    const { git, gh, calls } = fakes({ st: status({ current: null }) });
    await expect(shipChanges(git, gh, 'do the thing')).rejects.toThrow(/detached/i);
    expect(calls.push).toEqual([]);
  });

  it('refuses a repository with no origin BEFORE committing', async () => {
    const { git, gh, calls } = fakes({ remotes: [] });
    await expect(shipChanges(git, gh, 'do the thing')).rejects.toThrow(/origin/);
    expect(calls.commit).toEqual([]);
    // And without staging anything on the way out.
    expect(calls.add).toEqual([]);
  });

  it('refuses a clean tree without staging it first', async () => {
    const clean = status({ modified: [], not_added: [] });
    const { git, gh, calls } = fakes({ st: clean });
    await expect(shipChanges(git, gh, 'x')).rejects.toThrow(/clean/);
    expect(calls.add).toEqual([]);
  });

  it('puts the index back when the secret gate fires on what it staged', async () => {
    const { git, gh, calls } = fakes({
      diff: '+const key = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";\n'
    });
    await expect(shipChanges(git, gh, 'oops')).rejects.toThrow();
    expect(calls.add).toEqual(['-A']);
    expect(calls.reset).toBe(1);
    expect(calls.commit).toEqual([]);
  });

  it('leaves an index the user staged alone when the gate fires', async () => {
    const { git, gh, calls } = fakes({
      st: status({ staged: ['src/a.ts'], modified: [] }),
      diff: '+const key = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";\n'
    });
    await expect(shipChanges(git, gh, 'oops')).rejects.toThrow();
    expect(calls.reset).toBe(0);
  });
});

describe('what ship commits', () => {
  it('ships exactly the staged set when there is one', async () => {
    const { git, gh, calls } = fakes({
      st: status({ staged: ['src/a.ts'], modified: ['src/b.ts'], not_added: ['src/c.ts'] })
    });
    await shipChanges(git, gh, 'only a');
    // `add -A` would have swept b and c in behind the user's back.
    expect(calls.add).toEqual([]);
    expect(calls.commit).toEqual(['only a']);
  });

  it('stages everything when nothing is staged', async () => {
    const { git, gh, calls } = fakes();
    await shipChanges(git, gh, 'all of it');
    expect(calls.add).toEqual(['-A']);
  });
});

describe('what ship branches off', () => {
  it('forks a branch when HEAD is on the default branch, whatever it is called', async () => {
    const { git, gh, calls } = fakes({
      st: status({ current: 'develop' }),
      raw: (a) => (a[0] === 'symbolic-ref' ? 'origin/develop\n' : 'src/a.ts\n')
    });
    const out = await shipChanges(git, gh, 'add the thing');
    expect(calls.checkout).toEqual(['vellum/add-the-thing']);
    expect(out.branch).toBe('vellum/add-the-thing');
    expect(calls.create[0]!.base).toBe('develop');
  });

  it('stays on a feature branch and names no base', async () => {
    const { git, gh, calls } = fakes({
      raw: (a) => (a[0] === 'symbolic-ref' ? 'origin/main\n' : 'src/a.ts\n')
    });
    const out = await shipChanges(git, gh, 'more work');
    expect(calls.checkout).toEqual([]);
    expect(out.branch).toBe('feature-x');
    expect(calls.create[0]!.base).toBeUndefined();
  });
});

describe('what the PR body says', () => {
  it('lists the files of the branch, not of the last commit', async () => {
    const seen: string[][] = [];
    const { git, gh, calls } = fakes({
      st: status({ current: 'main' }),
      raw: (a) => {
        seen.push(a);
        if (a[0] === 'symbolic-ref') return 'origin/main\n';
        return 'src/a.ts\nsrc/b.ts\n';
      }
    });
    await shipChanges(git, gh, 'three commits worth');
    const diffCall = seen.find((a) => a[0] === 'diff');
    expect(diffCall).toEqual(['diff', '--name-only', 'main...HEAD']);
    expect(calls.create[0]!.body).toContain('- src/a.ts');
    expect(calls.create[0]!.body).toContain('- src/b.ts');
  });

  it('falls back to the last commit when there is no base to span', async () => {
    const seen: string[][] = [];
    const { git, gh } = fakes({
      raw: (a) => {
        seen.push(a);
        if (a[0] === 'symbolic-ref') return 'origin/main\n';
        return 'src/a.ts\n';
      }
    });
    await shipChanges(git, gh, 'on a feature branch');
    expect(seen.find((a) => a[0] === 'diff')).toEqual(['diff', '--name-only', 'HEAD~1']);
  });
});

describe('when the PR cannot be opened', () => {
  it('names the branch that is already pushed', async () => {
    const { git, gh, calls } = fakes({ createThrows: new Error('gh: not authenticated') });
    const err = await shipChanges(git, gh, 'work').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShipPartialError);
    expect((err as ShipPartialError).branch).toBe('feature-x');
    expect((err as Error).message).toContain('feature-x');
    expect((err as Error).message).toContain('not authenticated');
    // The point: the user must not be told to just run it again.
    expect(calls.push).toEqual([['origin', 'feature-x']]);
  });
});

describe('the message', () => {
  it('refuses an empty one before reading the repository', async () => {
    const st = vi.fn();
    const { gh } = fakes();
    await expect(shipChanges({ status: st } as unknown as ShipGit, gh, '   ')).rejects.toThrow(
      /commit message/
    );
    expect(st).not.toHaveBeenCalled();
  });

  it('takes the first line as the title, capped', async () => {
    const { git, gh, calls } = fakes();
    await shipChanges(git, gh, `${'a'.repeat(100)}\n\nbody text`);
    expect(calls.create[0]!.title).toHaveLength(72);
  });
});
