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

export function registerProjectHandlers(): void {
  ipcMain.handle(IPC.Projects.List, () => {
    return readProjects();
  });

  ipcMain.handle(
    IPC.Projects.Create,
    (_e, name: string, workspaceRoot: string | null) => {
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
    const projects = readProjects().filter((p) => p.id !== id);
    writeProjects(projects);
    broadcastChanged(projects);
  });
}
