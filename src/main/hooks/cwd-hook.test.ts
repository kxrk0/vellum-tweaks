import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { announceCwdChanges } from './cwd-hook';
import { stripComments } from '@shared/strip-comments';

/** The two things the announcer needs, and nothing else. */
function harness(): {
  emit: (root: string | null) => void;
  hooks: { setWorkspace: ReturnType<typeof vi.fn>; fire: ReturnType<typeof vi.fn> };
  order: string[];
  stop: () => void;
} {
  const order: string[] = [];
  let listener: ((root: string | null) => void) | null = null;
  const workspace = {
    onRootChanged(cb: (root: string | null) => void): () => void {
      listener = cb;
      return () => {
        listener = null;
      };
    },
  };
  const hooks = {
    setWorkspace: vi.fn((root: string | null) => {
      order.push(`bind:${root ?? 'null'}`);
    }),
    fire: vi.fn(async (event: string) => {
      order.push(`fire:${event}`);
      return null;
    }),
  };
  const stop = announceCwdChanges(workspace, hooks);
  return { emit: (root) => listener?.(root), hooks, order, stop };
}

describe('announceCwdChanges', () => {
  it('fires CwdChanged with the folder moved to and the one left', () => {
    const h = harness();
    h.emit('C:/work/beta');
    expect(h.hooks.fire).toHaveBeenCalledTimes(1);
    const [event, payload] = h.hooks.fire.mock.calls[0]!;
    expect(event).toBe('CwdChanged');
    expect(payload).toMatchObject({ cwd: 'C:/work/beta', previous: null });
  });

  it('carries the new root as `name`, because that is what a matcher probes', () => {
    // HookManager.matches reads `payload.name` first and regex-tests it, so a
    // hook scoped to one project is written the way a tool matcher is.
    const h = harness();
    h.emit('C:/work/beta');
    expect(h.hooks.fire.mock.calls[0]![1]).toMatchObject({ name: 'C:/work/beta' });
  });

  it('remembers where the session came from across two moves', () => {
    const h = harness();
    h.emit('C:/work/beta');
    h.emit('C:/work/gamma');
    expect(h.hooks.fire.mock.calls[1]![1]).toMatchObject({
      cwd: 'C:/work/gamma',
      previous: 'C:/work/beta',
    });
  });

  it('binds the hook manager BEFORE firing', () => {
    // This listener runs inside WorkspaceService.setRoot, above the rebinding
    // the main/index.ts override does afterwards — so a hook fired first would
    // run its command in the folder the user just left.
    const h = harness();
    h.emit('C:/work/beta');
    expect(h.order).toEqual(['bind:C:/work/beta', 'fire:CwdChanged']);
  });

  it('treats a detached workspace as a move to nowhere', () => {
    // clearRoot() is a root change the main/index.ts override never sees: it
    // patches setRoot only. Here both are the same event.
    const h = harness();
    h.emit('C:/work/beta');
    h.hooks.setWorkspace.mockClear();
    h.emit(null);
    expect(h.hooks.setWorkspace).toHaveBeenCalledWith(null);
    expect(h.hooks.fire.mock.calls[1]![1]).toMatchObject({
      cwd: null,
      previous: 'C:/work/beta',
      name: '',
    });
  });

  it('survives a hook that rejects', async () => {
    const h = harness();
    h.hooks.fire.mockRejectedValueOnce(new Error('hook blew up'));
    expect(() => h.emit('C:/work/beta')).not.toThrow();
    await Promise.resolve();
    // And the next move still reports the one before it.
    h.emit('C:/work/gamma');
    expect(h.hooks.fire.mock.calls[1]![1]).toMatchObject({ previous: 'C:/work/beta' });
  });

  it('stops announcing once unsubscribed', () => {
    const h = harness();
    h.stop();
    h.emit('C:/work/beta');
    expect(h.hooks.fire).not.toHaveBeenCalled();
  });
});

/**
 * Both hosts, held at their call sites — and the whole event list behind them.
 *
 * `announceCwdChanges` is pure and the CLI's fire is three lines inside a
 * closure reached by file URL, so the cases above say nothing about whether
 * either host announces anything, which is exactly the failure this event had
 * for as long as it existed: declared in `HookEvent`, offered in `HooksTab`'s
 * dropdown, produced by nobody. Comments come out first, because the paragraph
 * above each call names the symbol a gate would look for.
 */
describe('CwdChanged has a producer on both hosts', () => {
  const read = (rel: string): string =>
    stripComments(readFileSync(join(process.cwd(), 'src', ...rel.split('/')), 'utf-8'));

  it('the desktop subscribes to the workspace', () => {
    expect(read('main/index.ts'), 'main/index.ts never calls announceCwdChanges').toMatch(
      /announceCwdChanges\(\s*workspace\s*,\s*hookManager\s*\)/
    );
  });

  it('the CLI fires it from the workspace switch', () => {
    // Scoped to setWorkspaceRoot's own body: the bridge names other events
    // elsewhere, so a match anywhere in the file would pass on a switch that
    // announces nothing.
    const bridge = read('cli/bridge/agent-bridge.ts');
    const start = bridge.indexOf('setWorkspaceRoot: (absPath)');
    expect(start, 'the CLI no longer has a setWorkspaceRoot').toBeGreaterThan(-1);
    const body = bridge.slice(start, bridge.indexOf('listMemory:', start));
    expect(body, 'a /workspace switch announces no CwdChanged').toContain("'CwdChanged'");
  });

  it('the CLI binds the hook manager before it fires', () => {
    // The order cwd-hook.ts enforces on the desktop, asserted as text here
    // because this host has no seam: a hook's command defaults to the
    // manager's root, so firing first runs it in the folder just left.
    const bridge = read('cli/bridge/agent-bridge.ts');
    const bind = bridge.indexOf('hookManager?.setWorkspace(absPath)');
    const fire = bridge.indexOf("'CwdChanged'");
    expect(bind, 'the CLI switch no longer rebinds the hook manager').toBeGreaterThan(-1);
    expect(fire).toBeGreaterThan(bind);
  });
});

/**
 * Which declared hook events nothing fires.
 *
 * `HookEvent` is a union and `HooksTab` offers every member of it, so a member
 * with no `fire` call anywhere is an automation a user can configure and never
 * see run — with nothing on screen saying so. Measured when this was written:
 * twenty-one declared, eighteen produced, three not. Each of the three is a
 * decision recorded in CLAUDE.md rather than an oversight, so they are listed
 * by name with the reason; what this catches is the NEXT one, added to the
 * union and to the dropdown and wired nowhere.
 */
describe('every hook event the dropdown offers', () => {
  /** Every `.ts` under src that is not a test, comments stripped. */
  const sources = ((): string => {
    const out: string[] = [];
    (function walk(dir: string): void {
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts'))
          out.push(stripComments(readFileSync(p, 'utf-8')));
      }
    })(join(process.cwd(), 'src'));
    return out.join('\n');
  })();

  const events = ((): string[] => {
    const types = readFileSync(join(process.cwd(), 'src', 'shared', 'types.ts'), 'utf-8');
    const union = /export type HookEvent =([^;]+);/.exec(types)?.[1] ?? '';
    return [...union.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]!);
  })();

  /** Declared, offered, and deliberately not produced. Each needs its own fix. */
  const KNOWN_PRODUCERLESS: Record<string, string> = {
    FileChanged: 'the watcher fires on the agent\'s own writes — one hook run per write during a build',
    ConfigChange: 'needs a hooks dep threaded into the settings writer',
    InstructionsLoaded: 'needs a hooks dep threaded into ClaudeMdLoader, across three hosts',
  };

  it('is either produced or listed here with its reason', () => {
    expect(events.length, 'HookEvent stopped being a readable union').toBeGreaterThan(15);
    const unproduced = events.filter((e) => !sources.includes(`fire('${e}'`));
    expect(unproduced.sort()).toEqual(Object.keys(KNOWN_PRODUCERLESS).sort());
  });

  it('is offered in the dropdown exactly once, and only if declared', () => {
    // The two lists drifting apart is the other half: an event produced but
    // never offered cannot be configured either.
    const tab = stripComments(
      readFileSync(
        join(process.cwd(), 'src', 'renderer', 'src', 'components', 'settings', 'HooksTab.tsx'),
        'utf-8'
      )
    );
    const listed = /const HOOK_EVENTS: HookEvent\[\] = \[([^\]]+)\]/.exec(tab)?.[1] ?? '';
    const offered = [...listed.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]!);
    expect(offered.sort()).toEqual([...events].sort());
  });
});
