import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import type { TaskPreviewRefusal } from '@shared/types';
import * as path from 'node:path';

/**
 * Which command shows a task's work running, read from the worktree's own
 * package.json: the first of `dev`, `start`, `preview` it defines. The
 * refusals name what is missing and how to get it, because the fix is always
 * the user's (a script, or an env.yaml setup line that installs).
 */

/** The scripts a web project runs itself with, in the order they are meant for it. */
export const PREVIEW_SCRIPTS = ['dev', 'start', 'preview'] as const;

export type PreviewPlan = { ok: true; command: string } | { ok: false; code: TaskPreviewRefusal; reason: string };

export async function previewPlan(worktreePath: string): Promise<PreviewPlan> {
  const manifest = path.join(worktreePath, 'package.json');
  let scripts: Record<string, unknown>;
  try {
    const parsed = JSON.parse(await fs.readFile(manifest, 'utf8')) as { scripts?: unknown };
    scripts = parsed.scripts && typeof parsed.scripts === 'object' ? (parsed.scripts as Record<string, unknown>) : {};
  } catch {
    return { ok: false, code: 'no-manifest', reason: 'Only a project with a package.json can be previewed from here.' };
  }
  const script = PREVIEW_SCRIPTS.find((s) => typeof scripts[s] === 'string');
  if (!script) return { ok: false, code: 'no-script', reason: `Its package.json has no ${PREVIEW_SCRIPTS.join(', ')} script, so there is nothing to start.` };
  if (!existsSync(path.join(worktreePath, 'node_modules'))) {
    return {
      ok: false,
      code: 'no-dependencies',
      reason: 'The task\'s worktree has no node_modules. Add an install to .vellum/env.yaml setup (for example "npm install") so each task gets one.',
    };
  }
  return { ok: true, command: `npm run ${script}` };
}
