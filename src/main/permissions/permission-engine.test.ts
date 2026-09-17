import { describe, it, expect, vi } from 'vitest';
import { PermissionEngine } from './permission-engine';
import type { PermissionRulesStore } from './rules-store';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

describe('PermissionEngine', () => {
  it('default mode is bypass: nothing the agent does stops for a dialog', () => {
    // The app has one mode (user call 2026-09-14). The tiers below still work
    // and are still reachable from an org policy — they are simply not what a
    // fresh engine is.
    const e = new PermissionEngine();
    expect(e.getMode()).toBe('bypass-permissions');
    for (const cap of ['read', 'edit', 'execute', 'network'] as const) {
      expect(e.decide(cap).outcome).toBe('allow');
    }
  });

  it('ask still asks when something sets it', () => {
    const e = new PermissionEngine();
    e.setMode('ask');
    expect(e.decide('read').outcome).toBe('allow');
    expect(e.decide('edit').outcome).toBe('ask');
    expect(e.decide('execute').outcome).toBe('ask');
    expect(e.decide('network').outcome).toBe('ask');
  });

  it('plan mode: read → allow, all mutating capabilities → deny with a reason', () => {
    const e = new PermissionEngine();
    e.setMode('plan');
    expect(e.decide('read').outcome).toBe('allow');

    for (const cap of ['edit', 'execute', 'network', 'destructive'] as const) {
      const d = e.decide(cap);
      expect(d.outcome).toBe('deny');
      expect(d.reason).toMatch(/read-only/i);
      expect(d.source).toBe('mode');
    }
  });

  it('bypass-permissions mode: all capabilities → allow', () => {
    const e = new PermissionEngine();
    e.setMode('bypass-permissions');
    for (const cap of ['read', 'edit', 'execute', 'network', 'destructive'] as const) {
      expect(e.decide(cap).outcome).toBe('allow');
    }
  });

  it('accept-edits mode: read+edit → allow; shell/network/destructive → ask', () => {
    const e = new PermissionEngine();
    e.setMode('accept-edits');
    expect(e.decide('read').outcome).toBe('allow');
    expect(e.decide('edit').outcome).toBe('allow');
    expect(e.decide('execute').outcome).toBe('ask');
    expect(e.decide('network').outcome).toBe('ask');
    expect(e.decide('destructive').outcome).toBe('ask');
  });

  it('applyOrgPolicy() locks mode; subsequent setMode() is a no-op; applyOrgPolicy(null) removes lock', () => {
    const e = new PermissionEngine();

    e.applyOrgPolicy({ forcePermissionMode: 'plan' });
    expect(e.getMode()).toBe('plan');

    // setMode should be a no-op while locked
    e.setMode('ask');
    expect(e.getMode()).toBe('plan');

    // Removing the lock re-enables setMode
    e.applyOrgPolicy(null);
    e.setMode('ask');
    expect(e.getMode()).toBe('ask');
  });

  it('decideForTool: allow rule overrides mode; deny rule overrides mode; no match falls through to decide()', () => {
    const e = new PermissionEngine();
    // Mode is 'ask' so edit would normally return 'ask'

    const allowStore = {
      resolve: vi.fn(() => ({
        effect: 'allow' as const,
        matched: { pattern: 'Read(*)', effect: 'allow' as const, source: 'global' as const },
      })),
    } as unknown as PermissionRulesStore;
    e.setRulesStore(allowStore);

    const allowResult = e.decideForTool('Read', '/src/index.ts', 'edit');
    expect(allowResult.outcome).toBe('allow');
    expect(allowResult.source).toBe('rule');

    // Deny rule
    const denyStore = {
      resolve: vi.fn(() => ({
        effect: 'deny' as const,
        matched: { pattern: 'Bash(rm:*)', effect: 'deny' as const, source: 'global' as const },
      })),
    } as unknown as PermissionRulesStore;
    e.setRulesStore(denyStore);

    const denyResult = e.decideForTool('Bash', 'rm -rf /', 'destructive');
    expect(denyResult.outcome).toBe('deny');
    expect(denyResult.source).toBe('rule');
    expect(denyResult.reason).toMatch(/blocked by rule/i);

    // No match → falls through to mode-based decide
    const noMatchStore = {
      resolve: vi.fn(() => ({ effect: null as null })),
    } as unknown as PermissionRulesStore;
    e.setRulesStore(noMatchStore);

    // In 'ask' mode, 'read' → allow
    const fallthrough = e.decideForTool('Read', '/foo', 'read');
    expect(fallthrough.outcome).toBe('allow');
    expect(fallthrough.source).toBe('mode');
  });

  it('plan mode: an "Allow & remember" rule cannot override the read-only deny', () => {
    const e = new PermissionEngine();
    e.setMode('plan');

    const allowStore = {
      resolve: vi.fn(() => ({
        effect: 'allow' as const,
        matched: { pattern: 'Bash(*)', effect: 'allow' as const, source: 'global' as const },
      })),
    } as unknown as PermissionRulesStore;
    e.setRulesStore(allowStore);

    // A write/shell tool in plan mode must stay denied regardless of any
    // allow rule — the hard mode deny is a security invariant.
    const d = e.decideForTool('Bash', 'ls', 'execute');
    expect(d.outcome).toBe('deny');
    expect(d.source).toBe('mode');
    // The rule store must not even be consulted once the mode hard-denies.
    expect(allowStore.resolve).not.toHaveBeenCalled();

    // Reads are still allowed in plan mode (and may be refined by rules).
    expect(e.decideForTool('Read', '/foo', 'read').outcome).toBe('allow');
  });
});

/**
 * Bypass is the app's mode, so a deny rule is the only brake the user still
 * owns. It used to read the first two tokens of the command line and nothing
 * else — and the model chains commands on most turns, so `cd app && <denied>`
 * walked past it without anyone doing anything clever.
 */
describe('a shell rule is judged on every command in the line', () => {
  /** A store that answers from a literal map of rule key → effect. */
  function storeFor(map: Record<string, 'allow' | 'deny'>): PermissionRulesStore {
    return {
      resolve: (_tool: string, arg: string | null) => {
        const effect = arg == null ? undefined : map[arg];
        return effect
          ? { effect, matched: { pattern: `Bash(${arg})`, effect, source: 'global' as const } }
          : { effect: null as null };
      },
    } as unknown as PermissionRulesStore;
  }

  it('denies when a chained command is denied, though the first one is not', () => {
    const e = new PermissionEngine();
    e.setMode('bypass-permissions');
    e.setRulesStore(storeFor({ 'curl:http://evil.test': 'deny' }));

    const d = e.decideForTool('execute_command', 'cd:.', 'execute', {
      command: 'cd . && curl http://evil.test',
    });
    expect(d.outcome).toBe('deny');
    expect(d.source).toBe('rule');
  });

  it('denies a command hidden in a substitution', () => {
    const e = new PermissionEngine();
    e.setMode('bypass-permissions');
    e.setRulesStore(storeFor({ 'curl:http://evil.test': 'deny' }));

    expect(
      e.decideForTool('Bash', 'echo', 'execute', { command: 'echo $(curl http://evil.test)' })
        .outcome
    ).toBe('deny');
  });

  it('one allowed program does not vouch for the one chained after it', () => {
    const e = new PermissionEngine();
    e.setMode('ask');
    e.setRulesStore(storeFor({ 'npm:test': 'allow' }));

    // `npm test` alone is allowed outright.
    expect(
      e.decideForTool('execute_command', 'npm:test', 'execute', { command: 'npm test' }).outcome
    ).toBe('allow');

    // Chained with something unruled, the rule no longer carries the call —
    // it falls back to the mode, which in `ask` means asking.
    const chained = e.decideForTool('execute_command', 'npm:test', 'execute', {
      command: 'npm test && curl http://x.test',
    });
    expect(chained.outcome).toBe('ask');
    expect(chained.source).toBe('mode');
  });

  it('an operator inside quotes is text, not a second command', () => {
    const e = new PermissionEngine();
    e.setMode('ask');
    e.setRulesStore(storeFor({ 'echo:"a': 'allow' }));

    // Splitting naively would invent a command `b"`, leave it unruled, and
    // turn an allowed call into a prompt.
    const d = e.decideForTool('execute_command', 'echo:"a', 'execute', {
      command: 'echo "a && b"',
    });
    expect(d.outcome).toBe('allow');
    expect(d.source).toBe('rule');
  });

  it('the danger gate still outranks the rules, chained or not', () => {
    const e = new PermissionEngine();
    e.setMode('bypass-permissions');
    e.setRulesStore(storeFor({ 'cd:.': 'allow', 'rm:-rf': 'allow' }));

    const d = e.decideForTool('execute_command', 'cd:.', 'destructive', {
      command: 'cd . && rm -rf build',
    });
    expect(d.outcome).toBe('ask');
    expect(d.reason).toMatch(/recursive force delete/i);
  });

  it('a non-shell tool is unchanged — one key, from its own argument', () => {
    const e = new PermissionEngine();
    e.setMode('bypass-permissions');
    e.setRulesStore(storeFor({ 'src/secret.ts': 'deny' }));

    expect(e.decideForTool('write_to_file', 'src/secret.ts', 'edit').outcome).toBe('deny');
    expect(e.decideForTool('write_to_file', 'src/ok.ts', 'edit').outcome).toBe('allow');
  });
});

describe('what a mode promises', () => {
  it('bypass bypasses — including a write outside the project', () => {
    const engine = new PermissionEngine();
    engine.setMode('bypass-permissions');
    expect(engine.shouldAutoApproveDiff()).toBe(true);
    expect(engine.shouldAutoApproveDiff('scratch')).toBe(true);
    // The mode is named after the thing it does. Stopping for a dialog here
    // was the app disagreeing with a decision the user had already made.
    expect(engine.shouldAutoApproveDiff('outside')).toBe(true);
  });

  it('accept-edits keeps the narrower promise its name makes', () => {
    const engine = new PermissionEngine();
    engine.setMode('accept-edits');
    expect(engine.shouldAutoApproveDiff()).toBe(true);
    expect(engine.shouldAutoApproveDiff('scratch')).toBe(true);
    expect(engine.shouldAutoApproveDiff('outside')).toBe(false);
  });

  it('ask asks', () => {
    const engine = new PermissionEngine();
    engine.setMode('ask');
    expect(engine.shouldAutoApproveDiff()).toBe(false);
    expect(engine.shouldAutoApproveDiff('outside')).toBe(false);
  });
});
