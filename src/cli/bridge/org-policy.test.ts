import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { modelRefusal } from '../../main/org/model-gate';
import type { OrgPolicy } from '@shared/types';
import { buildOrgGate, loadOrgGate, policyDocument, type CliOrgPolicy } from './org-policy';

/**
 * The enterprise policy, on the two hosts that ignored it.
 *
 * `AgentDeps.orgPolicy` gates three things in `agent.ts`: the tool LIST the
 * model is shown (`allowedByPolicy`), the EXECUTE path behind it
 * (`policyRefusal`, for a name carried from the transcript), and which MCP
 * SERVERS survive (`allowedMcpByPolicy`). It is set by `ipc/chat.ts` and by
 * nothing in `src/cli` — measured 2026-09-22: zero occurrences of `orgPolicy`
 * in the whole directory.
 *
 * Absent, it is not "no restrictions configured" but "restrictions removed" —
 * the optional-dep asymmetry this codebase has now met for `fileStateTracker`,
 * `skillLoader`, `privacy`, `sessions`, `secrets` and `hooks`. And the policy
 * file is deliberately a SYSTEM path, so an administrator can bind the
 * machine; a CLI on that machine was the hole, `vellum serve` included, and
 * that one is reachable over the network.
 */

const policy = (over: Partial<CliOrgPolicy> = {}): CliOrgPolicy =>
  ({
    isToolDisabled: () => false,
    isProviderAllowed: () => true,
    isModelAllowed: () => true,
    get: () => ({ policy: null, source: 'none', locks: [] }),
    ...over,
  }) as CliOrgPolicy;

/**
 * The model rule belongs to `org/model-gate.ts` and this host delegates to it.
 * These cases pin the DELEGATION — that the CLI gets main's answer rather than
 * a second one written beside it.
 */
describe('the model rule this host uses is main’s', () => {
  it('lets an allowed pair through', () => {
    expect(modelRefusal('anthropic', 'claude-sonnet-5', policy())).toBeNull();
  });

  it('names the PROVIDER first when both are outside their lists', () => {
    // Switching the model cannot fix a forbidden provider, so naming the
    // model would send the user down the wrong road.
    const p = policy({
      isProviderAllowed: () => false,
      isModelAllowed: () => false,
      get: () => ({
        policy: {
          schemaVersion: '1',
          allowedProviders: ['anthropic'],
          allowedModels: ['claude-sonnet-5'],
        },
        source: 'system',
        locks: [],
      }),
    });
    const why = modelRefusal('ollama', 'gpt-oss:120b', p);
    expect(why).toContain('provider "ollama"');
    expect(why).not.toContain('model "gpt-oss:120b"');
  });

  it('lets everything through when this machine has no policy', () => {
    // The ordinary case. It must not read as "everything is forbidden".
    expect(modelRefusal('ollama', 'anything', undefined)).toBeNull();
  });
});

describe('buildOrgGate', () => {
  it('refuses nothing when this machine has no policy', () => {
    // The ordinary case, and the one that must not invert: a machine with no
    // policy file is unrestricted, not locked out.
    const gate = buildOrgGate(null, () => 'should never be asked');
    expect(gate.policy).toBeNull();
    expect(gate.refuseModel('ollama', 'gpt-oss:120b')).toBeNull();
  });

  it('carries the policy through, so the Agent can be given it', () => {
    // Loading it and not handing it back is the whole defect this fixes,
    // one layer down.
    const p = policy();
    expect(buildOrgGate(p, () => null).policy).toBe(p);
  });

  it('delegates the model question to main rather than answering it here', () => {
    const asked: Array<[string, string]> = [];
    const gate = buildOrgGate(policy(), (provider, model) => {
      asked.push([provider, model]);
      return 'main said no';
    });
    expect(gate.refuseModel('ollama', 'gpt-oss:120b')).toBe('main said no');
    expect(asked).toEqual([['ollama', 'gpt-oss:120b']]);
  });

});

describe('policyDocument', () => {
  it('is null when there is no policy, so an applier removes any lock', () => {
    // `PermissionEngine.applyOrgPolicy(null)` clears `lockedMode` and
    // `PrivacyManager.applyOrgPolicy(null)` clears its overrides. Null has to
    // reach them for a policy that has been withdrawn to stop applying.
    expect(policyDocument(buildOrgGate(null, () => null))).toBeNull();
  });

  it('hands over the DOCUMENT, not the loader', () => {
    // The appliers read `forcePermissionMode`, `forceLocalOnly` and
    // `forceRedactSecrets` off the raw policy. A loader in its place would
    // answer undefined for all three and lock nothing — silently.
    const doc = { schemaVersion: '1', forcePermissionMode: 'plan' } as OrgPolicy;
    const p = policy({ get: () => ({ policy: doc, source: 'system', locks: [] }) });
    expect(policyDocument(buildOrgGate(p, () => null))).toBe(doc);
  });

  it('is null when the loader read a file it could not parse', () => {
    // The loader's own reading: `load()` swallows an unparseable file per
    // location and `resolveOrgPolicy(null, null)` yields `policy: null`, so
    // the window enforces nothing either. One answer, both hosts.
    const p = policy({ get: () => ({ policy: null, source: 'none', locks: [] }) });
    expect(policyDocument(buildOrgGate(p, () => null))).toBeNull();
  });
});

describe('loadOrgGate', () => {
  it('answers open rather than throwing when nothing can be loaded', async () => {
    // A CLI that refused to run because an optional enterprise feature failed
    // to import would be a worse failure than the one this fixes.
    const gate = await loadOrgGate((() => {
      throw new Error('module not found');
    }) as unknown as Parameters<typeof loadOrgGate>[0]);
    expect(gate.policy).toBeNull();
    expect(gate.refuseModel('ollama', 'gpt-oss:120b')).toBeNull();
  });
});

/**
 * Wired on both paths, or it is one host's policy.
 */
const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

describe('the policy reaches both CLI hosts', () => {
  for (const parts of [
    ['src', 'cli', 'bridge', 'agent-bridge.ts'],
    ['src', 'cli', 'sub-commands', 'task.ts'],
  ]) {
    const file = parts.at(-1)!;

    it(`${file} loads it`, () => {
      expect(read(...parts), `${file} never loads an org policy`).toContain('loadOrgGate(');
    });

    it(`${file} hands it to the Agent`, () => {
      // The load alone is not the wiring: `orgPolicy` is the field `agent.ts`
      // reads, and without it the tool list is unfiltered.
      expect(read(...parts), `${file} loads a policy and never passes it`).toMatch(/\borgPolicy\b/);
    });

    it(`${file} applies the forced half to both subsystems`, () => {
      // `forcePermissionMode` LOCKS the permission engine and
      // `forceLocalOnly` / `forceRedactSecrets` / `disableTelemetry` are
      // overrides the privacy manager merges in `get()`. Neither is reached by
      // filtering tools, and `main/index.ts` applies both at boot. Measured on
      // this machine: the CLI engine defaults to `bypass-permissions`, so
      // without this a policy forcing `plan` changed nothing at all.
      const src = read(...parts);
      // Asked per RECEIVER, not by proximity: a loose window matched the
      // privacy call sitting near the engine and survived deleting the
      // engine's own, which a mutation sweep found.
      expect(src, `${file} never locks the permission mode`).toMatch(
        /permissionEngine[^;]{0,80}\.applyOrgPolicy\(/
      );
      expect(src, `${file} never applies the privacy overrides`).toContain(
        'privacy.applyOrgPolicy('
      );
    });

    it(`${file} refuses a forbidden model before the turn`, () => {
      // Filtering tools does not enforce a forbidden provider: this host
      // picks one at startup, so the refusal has to land before any turn.
      expect(read(...parts), `${file} never checks the model against the policy`).toContain(
        'refuseModel('
      );
    });
  }
});
