/**
 * Hub-mode projects IPC handler.
 *
 * Persists a flat Project[] to userData/projects.json. All mutations
 * broadcast Projects.Changed so connected renderer instances stay in sync.
 */

import { ipcMain, app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { IPC } from '@shared/ipc-channels';
import type { Project } from '@shared/types';

// ── Storage ──────────────────────────────────────────────────────────────────

function projectsFilePath(): string {
  return path.join(app.getPath('userData'), 'projects.json');
}

function workspaceIdFor(absPath: string | null): string | null {
  if (!absPath) return null;
  return crypto.createHash('sha1').update(absPath).digest('hex').slice(0, 12);
}

/** The project whose root hashes to `workspaceId`, for rebinding the root on a session switch. */
export function projectForWorkspaceId(workspaceId: string): Project | null {
  return readProjects().find((p) => p.workspaceId === workspaceId && !!p.workspaceRoot) ?? null;
}

/** True when the user added this folder as a repository. */
export function isRegisteredProjectPath(absPath: string): boolean {
  return readProjects().some((p) => p.workspaceRoot === absPath);
}

/** Deletes every chat bound to a workspace id. Installed by the chat IPC
 *  module, which alone owns the live agent sessions; a direct import from
 *  here would close the cycle (chat.ts already reads projects). */
let sweepChatsForWorkspace: ((workspaceId: string) => number) | null = null;

export function setProjectChatSweeper(fn: (workspaceId: string) => number): void {
  sweepChatsForWorkspace = fn;
}

function readProjects(): Project[] {
  try {
    const raw = fs.readFileSync(projectsFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    // Backfill workspaceId for any pre-migration entry.
    return (parsed as Project[]).map((p) => ({
      ...p,
      workspaceId: p.workspaceId ?? workspaceIdFor(p.workspaceRoot ?? null),
    }));
  } catch {
    return [];
  }
}

function writeProjects(projects: Project[]): void {
  fs.writeFileSync(projectsFilePath(), JSON.stringify(projects, null, 2), 'utf8');
}

function broadcastChanged(projects: Project[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.Projects.Changed, projects);
    }
  }
}

// ── Handlers ─────────────────────────────────────────────────────────────────

/**
 * Drop every project whose folder is a per-session sandbox.
 *
 * Called once at boot to repair state written before the guard below existed:
 * a project-less chat adopts `~/VellumCode/sessions/<id>` on its first tool,
 * and the renderer registered whatever root it was handed, so the sidebar
 * filled up with "repositories" named after chat ids that the user never
 * chose and that showed "No chats yet" — their chat was in Chats, where it
 * belongs.
 */
export function pruneScratchProjects(isScratchPath: (absPath: string) => boolean): number {
  const before = readProjects();
  const kept = before.filter((p) => !(p.workspaceRoot && isScratchPath(p.workspaceRoot)));
  if (kept.length === before.length) return 0;
  writeProjects(kept);
  broadcastChanged(kept);
  return before.length - kept.length;
}

/**
 * @param isScratchPath decides whether a folder is a session sandbox. The
 *   check lives HERE rather than in the renderer because the renderer learns
 *   the flag from one IPC path and binds the root from several: a session
 *   switch delivered the root through a state patch that carried no flag, so
 *   the one guard there was blind exactly when it mattered. This is the
 *   chokepoint every create goes through.
 */
export function registerProjectHandlers(
  isScratchPath: (absPath: string) => boolean
): void {
  ipcMain.handle(IPC.Projects.List, () => {
    return readProjects();
  });

  ipcMain.handle(
    IPC.Projects.Create,
    (_e, name: string, workspaceRoot: string | null) => {
      // A sandbox is where a chat with no project works; it is not a
      // repository and must never appear beside the folders the user chose.
      if (workspaceRoot && isScratchPath(workspaceRoot)) return null;
      const projects = readProjects();
      const now = Date.now();
      // Dedupe by workspace root — a repo maps to exactly one project. This
      // makes Create idempotent, so the renderer can safely "ensure a project
      // for this folder" on every workspace bind without racing the list or
      // spawning duplicates.
      if (workspaceRoot) {
        const existing = projects.find((p) => p.workspaceRoot === workspaceRoot);
        if (existing) {
          existing.updatedAt = now;
          writeProjects(projects);
          broadcastChanged(projects);
          return existing;
        }
      }
      const project: Project = {
        id: crypto.randomUUID(),
        name,
        workspaceRoot: workspaceRoot ?? null,
        workspaceId: workspaceIdFor(workspaceRoot ?? null),
        createdAt: now,
        updatedAt: now,
        pinned: false,
      };
      projects.unshift(project);
      writeProjects(projects);
      broadcastChanged(projects);
      return project;
    }
  );

  ipcMain.handle(IPC.Projects.Rename, (_e, id: string, name: string) => {
    const projects = readProjects();
    const target = projects.find((p) => p.id === id);
    if (!target) return;
    target.name = name;
    target.updatedAt = Date.now();
    writeProjects(projects);
    broadcastChanged(projects);
  });

  ipcMain.handle(IPC.Projects.Delete, (_e, id: string) => {
    const all = readProjects();
    const removed = all.find((p) => p.id === id) ?? null;
    const projects = all.filter((p) => p.id !== id);
    writeProjects(projects);
    broadcastChanged(projects);
    // The project's conversations go with it. Another project pointing at the
    // same folder would share the id, so only sweep when this was the last one.
    const workspaceId = removed?.workspaceId ?? null;
    if (!workspaceId) return 0;
    if (projects.some((p) => p.workspaceId === workspaceId)) return 0;
    return sweepChatsForWorkspace?.(workspaceId) ?? 0;
  });
}
