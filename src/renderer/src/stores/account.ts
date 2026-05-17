import { create } from 'zustand';
import type { AccountInfo, LoginFlowEvent } from '@shared/types';

type LoginPhase = LoginFlowEvent['phase'];

interface AccountState {
  account: AccountInfo | null;
  hydrated: boolean;
  loginPhase: LoginPhase;
  manualCode: string | null;
  errorMessage: string | null;
  /** Where the parked deviceToken arrived from — surfaces in the confirm
   *  prompt so the user understands what just happened. */
  arrivedVia: 'protocol' | 'polling' | null;
  modalOpen: boolean;

  setAccount: (a: AccountInfo | null) => void;
  setHydrated: () => void;
  applyLoginEvent: (e: LoginFlowEvent) => void;
  openModal: () => void;
  closeModal: () => void;
  resetLogin: () => void;
}

export const useAccount = create<AccountState>((set) => ({
  account: null,
  hydrated: false,
  loginPhase: 'idle',
  manualCode: null,
  errorMessage: null,
  arrivedVia: null,
  modalOpen: false,

  setAccount: (a) => set({ account: a }),
  setHydrated: () => set({ hydrated: true }),
  applyLoginEvent: (e) => {
    if (e.phase === 'opening' || e.phase === 'waiting') {
      set({
        loginPhase: e.phase,
        manualCode: e.manualCode,
        errorMessage: null,
        arrivedVia: null
      });
    } else if (e.phase === 'confirming') {
      set({ loginPhase: 'confirming', arrivedVia: e.arrivedVia, errorMessage: null });
    } else if (e.phase === 'verifying') {
      set({ loginPhase: 'verifying', errorMessage: null });
    } else if (e.phase === 'success') {
      set({ loginPhase: 'success', errorMessage: null });
      // Auto-close success modal after a short celebration.
      setTimeout(() => {
        set((s) =>
          s.loginPhase === 'success'
            ? { ...s, modalOpen: false, loginPhase: 'idle', arrivedVia: null }
            : s
        );
      }, 1600);
    } else if (e.phase === 'error') {
      set({ loginPhase: 'error', errorMessage: e.message });
    } else {
      set({ loginPhase: 'idle', manualCode: null, errorMessage: null, arrivedVia: null });
    }
  },
  openModal: () => set({ modalOpen: true }),
  closeModal: () =>
    set({
      modalOpen: false,
      loginPhase: 'idle',
      manualCode: null,
      errorMessage: null,
      arrivedVia: null
    }),
  resetLogin: () =>
    set({ loginPhase: 'idle', manualCode: null, errorMessage: null, arrivedVia: null })
}));
