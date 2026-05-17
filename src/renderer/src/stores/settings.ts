import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SettingsState {
  autoUpdate: boolean;
  setAutoUpdate: (v: boolean) => void;
  /** Discord Rich Presence — when on, Boost & Play sessions show
   *  "Oynuyor: Vellum Tweaks" in the user's Discord status. */
  discordRichPresence: boolean;
  setDiscordRichPresence: (v: boolean) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      autoUpdate: true,
      setAutoUpdate: (autoUpdate) => set({ autoUpdate }),
      discordRichPresence: true,
      setDiscordRichPresence: (discordRichPresence) => set({ discordRichPresence })
    }),
    { name: 'vellum-settings' }
  )
);
