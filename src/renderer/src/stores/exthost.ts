import { create } from 'zustand';
import type { ExtHostState } from '@shared/types';
import { toast } from '@/lib/toast';

interface ExtHostStore {
  state: ExtHostState;
  setState(state: ExtHostState): void;
}

const EMPTY: ExtHostState = { running: false, activations: [], statusBarItems: [], commands: [] };

export const useExtHost = create<ExtHostStore>((set) => ({
  state: EMPTY,
  setState: (state) => set({ state }),
}));

/** Bootstrap: fetch initial host state + subscribe to broadcasts. */
export async function bootstrapExtHost(): Promise<() => void> {
  const api = window.api?.extHost;
  if (!api) return () => {};

  const { setState } = useExtHost.getState();
  try {
    setState(await api.getState());
  } catch {
    // host not yet running — degrade silently.
  }

  const unsubState = api.onStateChanged((state) => setState(state));
  const unsubNotify = api.onNotify((n) => {
    const tone = n.level === 'error' ? 'error' : n.level === 'warning' ? 'info' : 'info';
    toast[tone](n.message);
  });

  return () => { unsubState(); unsubNotify(); };
}
