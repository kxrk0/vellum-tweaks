import { useOrgPolicy } from '@/stores/orgPolicy';
import type { OrgPolicyLock } from '@shared/types';
import { allowedByList } from '@shared/org-allow';

/**
 * Which providers and models this machine's org policy permits, and the words
 * it uses to say so.
 *
 * Main already REFUSES a forbidden pair at all four places a model is chosen
 * (org/model-gate.ts), so nothing here is what makes the policy bite — this is
 * what stops the refusal arriving as a surprise toast after a click. The two
 * lock entries the loader has produced all along, `providerAllowlist` and
 * `modelAllowlist`, were the last of the seven that reached no control.
 *
 * The rule itself is `allowedByList` in `shared/`, so the row a user sees
 * greyed out and the call main declines are answering the same question.
 */
export interface OrgAllows {
  provider(id: string): boolean;
  model(id: string): boolean;
  /** Set when a provider allowlist exists at all — the reason to show. */
  providerLock: OrgPolicyLock | null;
  /** Set when a model allowlist exists at all. */
  modelLock: OrgPolicyLock | null;
}

export function useOrgAllows(): OrgAllows {
  const resolved = useOrgPolicy((s) => s.policy);
  const policy = resolved.policy;
  const lock = (field: string): OrgPolicyLock | null =>
    resolved.locks.find((l) => l.field === field) ?? null;
  return {
    provider: (id) => allowedByList(policy?.allowedProviders, id),
    model: (id) => allowedByList(policy?.allowedModels, id),
    providerLock: lock('providerAllowlist'),
    modelLock: lock('modelAllowlist'),
  };
}

/** The reason a row is not offered, or null when it is. */
export function lockReason(allows: OrgAllows, kind: 'provider' | 'model', id: string): string | null {
  const ok = kind === 'provider' ? allows.provider(id) : allows.model(id);
  if (ok) return null;
  const l = kind === 'provider' ? allows.providerLock : allows.modelLock;
  if (!l) return null;
  return l.contact ? `${l.reason} ${l.contact}` : l.reason;
}
