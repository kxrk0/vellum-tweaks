import { create } from 'zustand';
import type { AccountPhase, AccountProfile, AccountSnapshot } from '@shared/types';

/**
 * The sign-in handshake, as the renderer sees it.
 *
 * The whole flow lives in main (it opens the browser and polls), so this store
 * is a mirror of one value plus three commands. It is a store rather than a
 * hook because two surfaces show the same handshake at once — the onboarding
 * step and the settings section — and a second copy of the state would let
 * them disagree about whether a code is still waiting.
 */
interface AccountStore {
  state: AccountPhase;
  /** Who is signed in on this machine, or null. Display only — the LICENSE is the authority. */
  profile: AccountProfile | null;
  hydrated: boolean;
  init(): Promise<void>;
  start(): Promise<void>;
  cancel(): Promise<void>;
  signOut(): Promise<void>;
}

export const useAccount = create<AccountStore>((set) => ({
  state: { phase: 'idle' },
  profile: null,
  hydrated: false,

  async init() {
    if (typeof window === 'undefined' || !window.api?.account) return;
    const snapshot: AccountSnapshot = await window.api.account.getState();
    set({ state: snapshot.phase, profile: snapshot.profile, hydrated: true });
    // The approval happens in a browser: the outcome arrives on its own.
    window.api.account.onStateChanged((s) => set({ state: s.phase, profile: s.profile }));
  },

  async start() {
    if (!window.api?.account) return;
    set({ state: await window.api.account.start() });
  },

  async cancel() {
    if (!window.api?.account) return;
    await window.api.account.cancel();
  },

  async signOut() {
    if (!window.api?.account) return;
    await window.api.account.signOut();
  },
}));

if (typeof window !== 'undefined' && window.api?.account) {
  void useAccount.getState().init();
}
