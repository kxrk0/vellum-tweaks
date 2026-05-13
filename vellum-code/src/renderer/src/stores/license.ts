import { create } from 'zustand';
import type { Entitlement, LicenseStatus } from '@shared/types';
import { ENTITLEMENTS } from '@shared/types';

interface LicenseStore {
  status: LicenseStatus;
  hydrated: boolean;
  init(): Promise<void>;
  activate(token: string): Promise<{ ok: boolean; error?: string }>;
  deactivate(): Promise<void>;
  hasEntitlement(e: Entitlement): boolean;
}

export const useLicenseStore = create<LicenseStore>((set, get) => ({
  status: { tier: 'free', payload: null, gracePeriod: false },
  hydrated: false,

  async init() {
    if (typeof window === 'undefined' || !window.api?.license) return;

    const status = await window.api.license.getStatus();
    set({ status, hydrated: true });

    window.api.license.onStatusChanged((s) => set({ status: s }));

    // Listen for deep-link license activation (vellum://license.activate?token=…)
    // Worker A parses the protocol URL and fires this CustomEvent.
    window.addEventListener('vellum:license.activate', (e) => {
      const token = (e as CustomEvent<string>).detail;
      if (token) void get().activate(token);
    });
  },

  async activate(token) {
    if (typeof window === 'undefined' || !window.api?.license) {
      return { ok: false, error: 'License API unavailable.' };
    }
    const result = await window.api.license.activate(token);
    if (result.ok) {
      set({ status: { tier: result.payload.tier, payload: result.payload, gracePeriod: false } });
    }
    return result.ok ? { ok: true } : { ok: false, error: result.error };
  },

  async deactivate() {
    if (typeof window === 'undefined' || !window.api?.license) return;
    const status = await window.api.license.deactivate();
    set({ status });
  },

  hasEntitlement(e: Entitlement): boolean {
    const { tier } = get().status;
    return ENTITLEMENTS[tier].includes(e);
  }
}));

// Auto-initialize on first import when the API is available.
if (typeof window !== 'undefined' && window.api?.license) {
  void useLicenseStore.getState().init();
}
