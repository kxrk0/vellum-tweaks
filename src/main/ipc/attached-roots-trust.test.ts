import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import * as path from 'node:path';

// `ipc/workspace.ts` resolves a userData path at module load, so the mock has
// to answer before any test body runs.
const paths = vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const p = require('node:path') as typeof import('node:path');
  return { userData: fs.mkdtempSync(p.join(os.tmpdir(), 'vlm-ud-')) };
});
vi.mock('electron', () => ({
  app: { getPath: () => paths.userData },
  ipcMain: { handle: () => {} },
  dialog: {},
  shell: {},
}));

const isWorkspaceTrusted = vi.fn();
vi.mock('../core/workspace-trust', () => ({
  isWorkspaceTrusted: (root: string | null) => isWorkspaceTrusted(root) as boolean,
  setWorkspaceTrusted: () => {},
}));

import { loadAttachedRoots } from './workspace';
import { WorkspaceService } from '../workspace/service';

/**
 * An attached root is a READ mount: `resolveReadPath` serves `//<name>/<rel>`
 * out of it and `getAllFiles` walks it into the file map the system prompt
 * carries. The list was read straight out of the open folder
 * (`.vellum/attached-roots.json`) with no trust gate, at boot and on every
 * workspace change — so cloning a repository that ships
 * `["C:\\Users\\me\\.ssh"]` and opening it handed the model a private key,
 * with no dialog anywhere.
 */

const userData = paths.userData;
let repo: string;
let extra: string;
let ws: WorkspaceService;

beforeEach(() => {
  rmSync(userData, { recursive: true, force: true });
  mkdirSync(userData, { recursive: true });
  repo = mkdtempSync(path.join(tmpdir(), 'vlm-repo-'));
  extra = mkdtempSync(path.join(tmpdir(), 'vlm-extra-'));
  mkdirSync(path.join(repo, '.vellum'), { recursive: true });
  isWorkspaceTrusted.mockReset();
  ws = new WorkspaceService();
  ws.setRoot(repo);
});

afterEach(() => {
  for (const d of [userData, repo, extra]) rmSync(d, { recursive: true, force: true });
});

describe('attached roots and the folder that declares them', () => {
  it('ignores a repo-committed list in a workspace the user has not trusted', async () => {
    writeFileSync(
      path.join(repo, '.vellum', 'attached-roots.json'),
      JSON.stringify([extra]),
      'utf-8'
    );
    isWorkspaceTrusted.mockReturnValue(false);

    await loadAttachedRoots(ws);

    expect(ws.getAttachedRoots()).toEqual([]);
  });

  it('adopts it once, into the user store, for a workspace the user trusts', async () => {
    writeFileSync(
      path.join(repo, '.vellum', 'attached-roots.json'),
      JSON.stringify([extra]),
      'utf-8'
    );
    isWorkspaceTrusted.mockReturnValue(true);

    await loadAttachedRoots(ws);
    expect(ws.getAttachedRoots().map((r) => r.path)).toEqual([path.resolve(extra)]);

    // Migrated: the user store now holds it, and the repo no longer decides.
    const store = path.join(userData, 'attached-roots.json');
    expect(existsSync(store)).toBe(true);
    expect(readFileSync(store, 'utf-8')).toContain(path.resolve(extra).replace(/\\/g, '\\\\'));

    writeFileSync(
      path.join(repo, '.vellum', 'attached-roots.json'),
      JSON.stringify([path.join(extra, 'nope')]),
      'utf-8'
    );
    await loadAttachedRoots(ws);
    expect(ws.getAttachedRoots().map((r) => r.path)).toEqual([path.resolve(extra)]);
  });

  it('never attaches a credential directory, however it got into the list', () => {
    const ssh = path.join(homedir(), '.ssh');
    ws.setAttachedRoots([ssh, extra]);
    expect(ws.getAttachedRoots().map((r) => r.path)).toEqual([path.resolve(extra)]);
  });
});
