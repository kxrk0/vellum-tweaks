import { create } from 'zustand';
import type { MarketplaceListing, MarketplaceRegistry } from '@shared/types';

interface MarketplaceState {
  listings: MarketplaceListing[];
  loading: boolean;
  error: string | null;
  /** ids of listings currently mid-install */
  installing: Set<string>;
  fetch(): Promise<void>;
  refresh(): Promise<void>;
  install(listing: MarketplaceListing): Promise<void>;
}

export const useMarketplace = create<MarketplaceState>((set, get) => ({
  listings: [],
  loading: false,
  error: null,
  installing: new Set<string>(),

  async fetch() {
    if (get().loading) return;
    set({ loading: true, error: null });
    try {
      const registry: MarketplaceRegistry = await window.api.marketplace.fetch();
      set({ listings: registry.listings, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load marketplace.'
      });
    }
  },

  async refresh() {
    set({ loading: true, error: null });
    try {
      const registry: MarketplaceRegistry = await window.api.marketplace.refresh();
      set({ listings: registry.listings, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to refresh marketplace.'
      });
    }
  },

  async install(listing) {
    const { installing } = get();
    if (installing.has(listing.id)) return;
    const next = new Set(installing);
    next.add(listing.id);
    set({ installing: next });
    try {
      await window.api.marketplace.install(listing);
    } finally {
      set((s) => {
        const updated = new Set(s.installing);
        updated.delete(listing.id);
        return { installing: updated };
      });
    }
  }
}));
