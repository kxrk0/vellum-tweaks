import { create } from 'zustand';
import type { ResolvedOrgPolicy, OrgPolicyLock } from '@shared/types';

interface OrgPolicyState {
  policy: ResolvedOrgPolicy;
  hydrated: boolean;
  /** Fetch the current policy from main and subscribe to future changes. */
  init(): Promise<() => void>;
  /** Re-read the policy files from disk and update the store. */
  reload(): Promise<void>;
}

const NONE: ResolvedOrgPolicy = { policy: null, source: 'none', locks: [] };

export const useOrgPolicy = create<OrgPolicyState>((set) => ({
  policy: NONE,
  hydrated: false,

  async init() {
    const api = window.api;
    if (!api?.orgPolicy) return () => {};

    const current = await api.orgPolicy.get();
    set({ policy: current, hydrated: true });

    const off = api.orgPolicy.onChanged((policy) => {
      set({ policy });
    });

    return off;
  },

  async reload() {
    const api = window.api;
    if (!api?.orgPolicy) return;
    const policy = await api.orgPolicy.reload();
    set({ policy });
  }
}));

/** Convenience selector — returns the lock for a given field, or null. */
export function selectOrgLock(field: string) {
  return (s: OrgPolicyState): OrgPolicyLock | null =>
    s.policy.locks.find((l) => l.field === field) ?? null;
}
