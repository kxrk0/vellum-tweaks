import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-org-test' } }));

import { resolveOrgPolicy } from './policy-loader';
import type { OrgPolicy } from '../../shared/types';

const p = (o: Partial<OrgPolicy>): OrgPolicy => o as OrgPolicy;

describe('resolveOrgPolicy — source selection', () => {
  it('system only → system, source=system', () => {
    const sys = p({ orgName: 'Acme', forceRedactSecrets: true });
    expect(resolveOrgPolicy(sys, null)).toEqual({ policy: sys, source: 'system' });
  });

  it('user only (no system) → user, source=user', () => {
    const user = p({ orgName: 'Me' });
    expect(resolveOrgPolicy(null, user)).toEqual({ policy: user, source: 'user' });
  });

  it('neither → null, source=none', () => {
    expect(resolveOrgPolicy(null, null)).toEqual({ policy: null, source: 'none' });
  });

  it('system WITHOUT allowUserOverride ignores the user file entirely', () => {
    const sys = p({ forceRedactSecrets: true, allowUserOverride: false });
    const user = p({ forceRedactSecrets: false });
    expect(resolveOrgPolicy(sys, user)).toEqual({ policy: sys, source: 'system' });
  });
});

describe('resolveOrgPolicy — allowUserOverride cannot RELAX org enforcement', () => {
  it('a user file cannot turn off a forced enforcement field the org set', () => {
    const sys = p({ orgName: 'Acme', allowUserOverride: true, forceRedactSecrets: true, forcePermissionMode: 'ask' });
    const user = p({ orgName: 'Mine', forceRedactSecrets: false, forcePermissionMode: 'bypass-permissions' });
    const { policy, source } = resolveOrgPolicy(sys, user);
    expect(source).toBe('user');
    // Org enforcement preserved despite the hostile user file...
    expect(policy?.forceRedactSecrets).toBe(true);
    expect(policy?.forcePermissionMode).toBe('ask');
    // ...but a cosmetic, non-enforcement field the user set still applies.
    expect(policy?.orgName).toBe('Mine');
  });

  it('a user file cannot WIDEN an org provider/model allowlist', () => {
    const sys = p({ allowUserOverride: true, allowedProviders: ['anthropic'], allowedModels: ['claude-opus-4-8'] });
    const user = p({ allowedProviders: ['anthropic', 'openai', 'evil'], allowedModels: ['gpt-4o'] });
    const { policy } = resolveOrgPolicy(sys, user);
    expect(policy?.allowedProviders).toEqual(['anthropic']);
    expect(policy?.allowedModels).toEqual(['claude-opus-4-8']);
  });

  it('a user file CAN add a restriction the org left unset (tighten gaps)', () => {
    const sys = p({ allowUserOverride: true, forceRedactSecrets: true }); // no disabledTools set
    const user = p({ disabledTools: ['execute_command'] });
    const { policy } = resolveOrgPolicy(sys, user);
    expect(policy?.disabledTools).toEqual(['execute_command']); // gap filled
    expect(policy?.forceRedactSecrets).toBe(true); // org field still enforced
  });

  it('a user file cannot flip allowUserOverride off to escape future enforcement', () => {
    const sys = p({ allowUserOverride: true, forceLocalOnly: true });
    const user = p({ allowUserOverride: false, forceLocalOnly: false });
    const { policy } = resolveOrgPolicy(sys, user);
    expect(policy?.allowUserOverride).toBe(true);
    expect(policy?.forceLocalOnly).toBe(true);
  });
});
