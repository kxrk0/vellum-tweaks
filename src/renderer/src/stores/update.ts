import { create } from 'zustand';

export type UpdatePhase =
  | 'idle'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

interface UpdateState {
  phase: UpdatePhase;
  newVersion: string | null;
  percent: number;
  errorMessage: string | null;
  /**
   * Whether the cold-start modal is currently visible. Settings card and the
   * modal share the same underlying phase, but the modal is dismissable —
   * dismissing only flips this flag, leaving the user a way back via Settings.
   */
  modalShown: boolean;

  setAvailable: (version: string | null, openModal: boolean) => void;
  setDownloading: (percent: number) => void;
  setDownloaded: (version: string | null) => void;
  setInstalling: () => void;
  setError: (msg: string) => void;
  closeModal: () => void;
  openModal: () => void;
  reset: () => void;
}

export const useUpdate = create<UpdateState>((set) => ({
  phase: 'idle',
  newVersion: null,
  percent: 0,
  errorMessage: null,
  modalShown: false,

  setAvailable: (version, openModal) =>
    set((s) => ({
      phase: 'available',
      newVersion: version,
      percent: 0,
      errorMessage: null,
      // First detection of this version → optionally open modal.
      // If we already had this version available, keep modalShown as-is.
      modalShown: openModal ? true : s.modalShown
    })),
  setDownloading: (percent) =>
    set({ phase: 'downloading', percent, errorMessage: null }),
  setDownloaded: (version) =>
    set({ phase: 'downloaded', newVersion: version, percent: 100, errorMessage: null }),
  setInstalling: () => set({ phase: 'installing', errorMessage: null }),
  setError: (msg) => set({ phase: 'error', errorMessage: msg }),
  closeModal: () => set({ modalShown: false }),
  openModal: () => set({ modalShown: true }),
  reset: () =>
    set({
      phase: 'idle',
      newVersion: null,
      percent: 0,
      errorMessage: null,
      modalShown: false
    })
}));
