/**
 * Projects store — agent-first Hub mode (Phase 46).
 *
 * A Project is a named container that groups chat sessions under a single
 * workspaceRoot. Projects are persisted via IPC to userData/projects.json
 * in the main process. Each ChatSession already carries a workspaceId;
 * projects are the UI layer on top of that, providing named grouping,
 * pinning, and a stable navigation anchor.
 *
 * The active project is the one the user is currently viewing in Hub mode.
 * Switching projects switches the "welcome" headline but does NOT switch the
 * agent workspace automatically — that still goes through the workspace IPC.
 */

import { create } from 'zustand';
import type { Project } from '@shared/types';
import { useChat } from './chat';
import { useChatSessions } from './chat-sessions';
import { host } from '@/lib/host';
import { toast } from '@/lib/toast';
import { t } from '@/i18n';

const ACTIVE_STORAGE_KEY = 'vellum.hub.activeProjectId';

function loadActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveActiveProjectId(id: string | null): void {
  try {
    if (id === null) {
      localStorage.removeItem(ACTIVE_STORAGE_KEY);
    } else {
      localStorage.setItem(ACTIVE_STORAGE_KEY, id);
    }
  } catch {
    // localStorage unavailable — degrade silently
  }
}

interface ProjectsState {
  projects: Project[];
  activeProjectId: string | null;
  loading: boolean;
  /** The reader chose to work outside any project; the composer's project
   *  pill leaves until a project is bound again (user call 2026-09-06). */
  declined: boolean;

  setProjects(projects: Project[]): void;
  setActiveProjectId(id: string | null): void;
  setDeclined(v: boolean): void;

  /**
   * Fetch all projects from main and subscribe to change broadcasts.
   * Returns unsubscribe fn.
   */
  bootstrap(): () => void;

  createProject(name: string, workspaceRoot: string | null): Promise<Project | null>;
  /**
   * Ensure a project exists for the bound workspace root and make it active.
   * Idempotent — main dedupes by root, so this is safe to call on every
   * workspace bind even before the list has loaded. No-op for a null root.
   */
  ensureProjectForRoot(root: string | null): Promise<void>;
  renameProject(id: string, name: string): Promise<void>;
  deleteProject(id: string): Promise<void>;
}

export const useProjects = create<ProjectsState>((set, get) => ({
  projects: [],
  activeProjectId: loadActiveProjectId(),
  loading: false,
  declined: false,

  setProjects: (projects) => set({ projects }),

  setActiveProjectId: (id) => {
    saveActiveProjectId(id);
    set({ activeProjectId: id, ...(id ? { declined: false } : {}) });
  },
  setDeclined: (v) => set({ declined: v }),

  bootstrap: () => {
    if (typeof window === 'undefined' || !window.api?.projects) {
      return () => {};
    }

    set({ loading: true });

    void window.api.projects.list().then((projects) => {
      set({ projects, loading: false });

      // If stored activeProjectId no longer exists, reset it.
      const stored = get().activeProjectId;
      if (stored && !projects.some((p) => p.id === stored)) {
        saveActiveProjectId(null);
        set({ activeProjectId: null });
      }
    });

    const unsub = window.api.projects.onChanged((projects) => {
      set({ projects });
    });

    return unsub;
  },

  createProject: async (name, workspaceRoot) => {
    if (!window.api?.projects) return null;
    try {
      const project = await window.api.projects.create(name, workspaceRoot);
      // Main refuses a session sandbox — a chat with no project works in one,
      // and it is not a repository. Nothing to select, nothing to insert.
      if (!project) return null;
      // Main fires projects:changed synchronously before the IPC resolves,
      // so by the time we get here the bootstrap listener has already set
      // the new list. Optimistic insertion would duplicate the entry.
      saveActiveProjectId(project.id);
      set({ activeProjectId: project.id });
      return project;
    } catch {
      return null;
    }
  },

  ensureProjectForRoot: async (root) => {
    if (!root || !window.api?.projects) return;
    const existing = get().projects.find((p) => p.workspaceRoot === root);
    if (existing) {
      if (get().activeProjectId !== existing.id) {
        saveActiveProjectId(existing.id);
        set({ activeProjectId: existing.id });
      }
      return;
    }
    // Name the project after the folder. createProject sets it active; main
    // dedupes by root so a stale list can't spawn a duplicate.
    const name = root.split(/[/\\]/).filter(Boolean).pop() ?? root;
    await get().createProject(name, root);
  },

  renameProject: async (id, name) => {
    if (!window.api?.projects) return;
    await window.api.projects.rename(id, name);
  },

  deleteProject: async (id) => {
    if (!window.api?.projects) return;
    const removed = get().projects.find((p) => p.id === id) ?? null;
    const wasActive = get().activeProjectId === id;
    const chatsRemoved = (await window.api.projects.delete(id)) ?? 0;
    set((s) => {
      const next = s.projects.filter((p) => p.id !== id);
      // Deleting the ACTIVE project used to leave its folder bound: the agent
      // kept editing a repo that no longer had a row in the sidebar and the
      // context bar still named it. Detaching is the honest end state — the
      // user picks where to go next rather than being dropped into whichever
      // project happened to be first in the list.
      const nextActive = wasActive ? null : s.activeProjectId;
      saveActiveProjectId(nextActive);
      return { projects: next, activeProjectId: nextActive };
    });
    if (wasActive) {
      await window.api.workspace?.closeRoot?.().catch(() => {});
      useChat.getState().setWorkspaceRoot(null);
      // The open conversation belonged to the project that just went away —
      // land on the welcome screen instead of a transcript with no repo.
      useChat.getState().resetChat();
      useChatSessions.getState().setActiveChatId(null);
      host.send({ type: 'reset-chat' });
    }
    if (removed) {
      // No undo: the project's conversations are deleted with it, and
      // re-adding the folder cannot bring them back — an Undo that restored
      // only the row would be a promise about the history it just destroyed.
      toast.success(
        chatsRemoved > 0
          ? t('hub.projectDeletedWithChats', { name: removed.name, count: chatsRemoved })
          : t('hub.projectDeleted', { name: removed.name })
      );
    }
  },
}));
