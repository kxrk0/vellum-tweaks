import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AgentSavePayload } from '@shared/types';
import { loadAgentDefs } from '../agent/agent-defs';
import type { WorkspaceService } from '../workspace/service';

/** Built-in agent names that must never be overwritten. */
const BUILTIN_GUARD = new Set<string>([
  'agent', 'ask', 'plan', 'debug', 'reviewer', 'multitask',
  'general-purpose', 'explore',
]);

function formatFrontmatter(p: AgentSavePayload): string {
  const lines: string[] = ['---'];
  lines.push(`name: ${p.name}`);
  if (p.description.trim()) lines.push(`description: ${p.description.trim()}`);
  if (p.mode && p.mode !== 'agent') lines.push(`mode: ${p.mode}`);
  const toolList = p.tools.split(',').map((t) => t.trim()).filter(Boolean);
  if (toolList.length > 0) lines.push(`tools: ${toolList.join(', ')}`);
  if (p.model && p.model !== 'inherit') lines.push(`model: ${p.model}`);
  lines.push('---');
  return lines.join('\n') + '\n';
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export function registerAgentsHandlers(
  mainWindow: BrowserWindow,
  workspace: WorkspaceService
): void {
  const broadcast = (defs: Awaited<ReturnType<typeof loadAgentDefs>>): void => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.Agents.Changed, defs);
    }
  };

  ipcMain.handle(IPC.Agents.List, async () => {
    return loadAgentDefs(workspace.getRoot());
  });

  ipcMain.handle(IPC.Agents.Save, async (_e, payload: AgentSavePayload) => {
    const { name, instructions, scope = 'project' } = payload;

    if (!name.trim()) return { ok: false, error: 'Name is required.' };
    if (BUILTIN_GUARD.has(name.trim())) {
      return { ok: false, error: `"${name}" is a built-in agent and cannot be overwritten.` };
    }

    let dir: string;
    if (scope === 'user') {
      dir = path.join(os.homedir(), '.vellum', 'agents');
    } else {
      const root = workspace.getRoot();
      if (!root) return { ok: false, error: 'No workspace open; cannot save a project-scoped agent.' };
      dir = path.join(root, '.vellum', 'agents');
    }

    await ensureDir(dir);
    const filename = `${slugify(name)}.md`;
    const filePath = path.join(dir, filename);
    const content = formatFrontmatter(payload) + '\n' + (instructions.trim() ? instructions : '');
    await fs.writeFile(filePath, content, 'utf-8');

    const updated = await loadAgentDefs(workspace.getRoot());
    broadcast(updated);
    return { ok: true };
  });

  ipcMain.handle(IPC.Agents.Delete, async (_e, name: string) => {
    if (BUILTIN_GUARD.has(name)) {
      return { ok: false, error: `"${name}" is a built-in agent and cannot be deleted.` };
    }

    // Try project scope first, fall back to user scope.
    const root = workspace.getRoot();
    const candidates: string[] = [];
    if (root) candidates.push(path.join(root, '.vellum', 'agents', `${slugify(name)}.md`));
    candidates.push(path.join(os.homedir(), '.vellum', 'agents', `${slugify(name)}.md`));

    let deleted = false;
    for (const fp of candidates) {
      try {
        await fs.unlink(fp);
        deleted = true;
        break;
      } catch {
        // file not found at this location — try next
      }
    }

    if (!deleted) return { ok: false, error: `Agent "${name}" not found.` };

    const updated = await loadAgentDefs(workspace.getRoot());
    broadcast(updated);
    return { ok: true };
  });
}
