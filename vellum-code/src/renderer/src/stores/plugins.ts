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
    // One-shot toast on boot if any plugin failed to load — easy miss
    // otherwise (Settings → Plugins is the only surface), and a silent
    // failed plugin is exactly the kind of thing the user needs to know.
    const errored = initial.filter((p) => !!p.loadError);
    if (errored.length > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vlm:toast', {
        detail: {
          tone: 'error',
          message: `${errored.length} plugin${errored.length === 1 ? '' : 's'} failed to load — see /plugins or Settings.`,
        },
      }));
    }
  } catch {
    // Plugin host not yet wired — degrade silently.
  }

  const unsub = window.api.plugins.onChanged((plugins) => {
    setPlugins(plugins);
  });

  return unsub;
}
