import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface UserProfile {
  id: string;
  name: string;
  tweakIds: string[];
  createdAt: number;
}

interface ProfilesState {
  saved: UserProfile[];
  add: (profile: Omit<UserProfile, 'id' | 'createdAt'>) => void;
  remove: (id: string) => void;
  rename: (id: string, name: string) => void;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export const useProfiles = create<ProfilesState>()(
  persist(
    (set) => ({
      saved: [],
      add: (profile) =>
        set((s) => ({
          saved: [...s.saved, { ...profile, id: uid(), createdAt: Date.now() }]
        })),
      remove: (id) => set((s) => ({ saved: s.saved.filter((p) => p.id !== id) })),
      rename: (id, name) =>
        set((s) => ({
          saved: s.saved.map((p) => (p.id === id ? { ...p, name } : p))
        }))
    }),
    { name: 'vellum-profiles' }
  )
);
