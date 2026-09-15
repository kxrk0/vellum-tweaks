import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';

/**
 * The repository list holds folders the USER chose. A chat with no project
 * works in `~/VellumCode/sessions/<id>`, and the renderer used to register
 * whatever root it was handed — so the sidebar filled with "repositories"
 * named after chat ids, each showing "No chats yet" while its chat sat in
 * Chats where it belonged (user report 2026-09-13).
 *
 * The renderer had a guard, and it was blind on the path that mattered: it
 * compared against the scratch BASE, while a sandbox is a directory under it,
 * and the session-switch state patch carried no scratch flag at all. So the
 * check moved here, to the one call every create goes through.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-projects-'));

vi.mock('electron', () => ({
  app: { getPath: () => tmp },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));

const { registerProjectHandlers, pruneScratchProjects, isRegisteredProjectPath } = await import(
  './projects'
);
const { ipcMain } = (await import('electron')) as unknown as {
  ipcMain: { handle: ReturnType<typeof vi.fn> };
};

const SCRATCH = path.join(os.homedir(), 'VellumCode');
const SESSIONS = path.join(SCRATCH, 'sessions');
/**
 * Mirrors WorkspaceService.isScratchPath. It used to claim everything under
 * `~/VellumCode`, and this local copy claimed it too — which is why nothing
 * here noticed that `~/VellumCode/repos/<name>`, where every GitHub clone
 * lands, was being refused as a sandbox.
 */
const isScratchPath = (p: string): boolean =>
  p === SCRATCH || p === SESSIONS || p.startsWith(SESSIONS + path.sep);

/** The handler main registered for a channel. */
function handlerFor(channel: string): (...a: unknown[]) => unknown {
  const call = ipcMain.handle.mock.calls.find((c) => c[0] === channel);
  if (!call) throw new Error(`no handler for ${channel}`);
  return call[1] as (...a: unknown[]) => unknown;
}

function projectsFile(): string {
  return path.join(tmp, 'projects.json');
}

beforeEach(() => {
  try {
    fs.unlinkSync(projectsFile());
  } catch {
    /* first run */
  }
  ipcMain.handle.mockClear();
  registerProjectHandlers(isScratchPath);
});

describe('Projects.Create — the sandbox guard', () => {
  it('registers a repository cloned into the default clone directory', () => {
    // `defaultCloneDir()` is `~/VellumCode/repos`. A clone that lands there is
    // a repository the user chose, not a place a project-less chat scribbled
    // in, and refusing it left the sidebar empty after a successful clone.
    const cloned = path.join(SCRATCH, 'repos', 'some-repo');
    const project = handlerFor('projects:create')({}, 'some-repo', cloned) as { workspaceRoot: string } | null;
    expect(project).not.toBeNull();
    expect(project!.workspaceRoot).toBe(cloned);
  });

  it('refuses a session sandbox', () => {
    const create = handlerFor('projects:create');
    const sandbox = path.join(SCRATCH, 'sessions', 'd1f4a050ceb');
    expect(create({}, 'd1f4a050-ceb', sandbox)).toBeNull();
    expect(isRegisteredProjectPath(sandbox)).toBe(false);
  });

  it('refuses the scratch root itself', () => {
    const create = handlerFor('projects:create');
    expect(create({}, 'VellumCode', SCRATCH)).toBeNull();
  });

  it('still accepts a folder the user chose', () => {
    const create = handlerFor('projects:create');
    const real = path.join(os.homedir(), 'Desktop', 'RawAccel');
    const made = create({}, 'RawAccel', real) as { name: string } | null;
    expect(made?.name).toBe('RawAccel');
    expect(isRegisteredProjectPath(real)).toBe(true);
  });

  it('still accepts a project with no folder at all', () => {
    const create = handlerFor('projects:create');
    expect(create({}, 'Untitled', null)).not.toBeNull();
  });
});

describe('pruneScratchProjects', () => {
  it('drops sandboxes already written and keeps real repositories', () => {
    const create = handlerFor('projects:create');
    const real = path.join(os.homedir(), 'Desktop', 'RawAccel');
    create({}, 'RawAccel', real);
    // Write a sandbox entry the way the old renderer would have.
    const sandbox = path.join(SCRATCH, 'sessions', 'abc123');
    const raw = JSON.parse(fs.readFileSync(projectsFile(), 'utf8')) as unknown[];
    raw.push({ id: 'x', name: 'abc123', workspaceRoot: sandbox, workspaceId: 'x' });
    fs.writeFileSync(projectsFile(), JSON.stringify(raw));

    expect(pruneScratchProjects(isScratchPath)).toBe(1);
    expect(isRegisteredProjectPath(sandbox)).toBe(false);
    expect(isRegisteredProjectPath(real)).toBe(true);
  });

  it('is a no-op when there is nothing to drop', () => {
    const create = handlerFor('projects:create');
    create({}, 'RawAccel', path.join(os.homedir(), 'Desktop', 'RawAccel'));
    expect(pruneScratchProjects(isScratchPath)).toBe(0);
  });
});
