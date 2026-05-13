import { create } from 'zustand';
import type { InstalledPlugin } from '@shared/types';

interface PluginsState {
  plugins: InstalledPlugin[];
  setPlugins(plugins: InstalledPlugin[]): void;
}

export const usePlugins = create<PluginsState>((set) => ({
  plugins: [],
  setPlugins: (plugins) => set({ plugins })
}));

/** Bootstrap: fetch initial plugin list + subscribe to Changed broadcasts. */
export async function bootstrapPlugins(): Promise<() => void> {
  const { setPlugins } = usePlugins.getState();

  try {
    const initial = await window.api.plugins.list();
    setPlugins(initial);
  } catch {
    // Plugin host not yet wired — degrade silently.
  }

  const unsub = window.api.plugins.onChanged((plugins) => {
    setPlugins(plugins);
  });

  return unsub;
}
