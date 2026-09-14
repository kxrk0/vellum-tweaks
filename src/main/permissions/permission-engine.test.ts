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
