import { create } from 'zustand';
import type { BackgroundTaskSummary } from '@shared/types';

interface BackgroundState {
  tasks: BackgroundTaskSummary[];
  setTasks: (tasks: BackgroundTaskSummary[]) => void;
  updateTask: (id: string, patch: Partial<BackgroundTaskSummary>) => void;
  appendOutput: (id: string, line: string) => void;
}

export const useBackground = create<BackgroundState>((set) => ({
  tasks: [],

  setTasks: (tasks) => set({ tasks }),

  updateTask: (id, patch) =>
    set((s) => ({
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
    })),

  appendOutput: (id, line) =>
    set((s) => ({
      tasks: s.tasks.map((t) => {
        if (t.id !== id) return t;
        const recent = t.recentOutput ?? [];
        // Keep last 50 lines max.
        const next = recent.length >= 50 ? [...recent.slice(1), line] : [...recent, line];
        return { ...t, recentOutput: next };
      })
    }))
}));

/**
 * Bootstrap: fetch initial snapshot + subscribe to broadcasts.
 * Called once from App.tsx on mount; returns an unsubscribe function.
 */
export async function bootstrapBackground(): Promise<() => void> {
  const { setTasks, updateTask, appendOutput } = useBackground.getState();

  try {
    const initial = await window.api.background.list();
    setTasks(initial);
  } catch {
    // Background manager not yet wired in main — degrade silently.
  }

  const unsubUpdate = window.api.background.onUpdate((tasks) => {
    setTasks(tasks);
  });

  const unsubOutput = window.api.background.onOutput(({ id, line }) => {
    // Ensure the task exists before appending; if not, no-op.
    const task = useBackground.getState().tasks.find((t) => t.id === id);
    if (task) {
      appendOutput(id, line);
    } else {
      // Task may have just been dispatched and not yet reflected in the store;
      // create a placeholder update so output lines are not lost entirely.
      updateTask(id, { recentOutput: [line] });
    }
  });

  return () => {
    unsubUpdate();
    unsubOutput();
  };
}
