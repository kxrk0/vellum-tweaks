import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Message } from '../providers/types';
import type { PendingLessons } from '@shared/types';
import { LESSONS_SYSTEM, buildLessonsPrompt, lessonDigest, parseLessons, verifyLessons } from './lessons';
import type { BrainClaim } from './brain-doc';
import { logger } from '../core/logger';

/**
 * Turns landed tasks into lesson proposals (brain/lessons.ts), and keeps
 * them until the user accepts or dismisses them.
 *
 * Only in a project that has a brain (`.vellum/brain/` exists): the brain is
 * opt-in, and a lesson for a project without one would have nowhere to go.
 * A task already landed when the app starts is not re-read — the first look
 * is a baseline, the way `on-commit` treats HEAD.
 */

export interface HarvestFleet {
  list(): Array<{ id: string; prompt: string; chatId?: string; landed?: string; worktreePath?: string }>;
  onChange(cb: () => void): () => void;
}

export interface HarvestDeps {
  /** The bound folder, when it has a brain; null otherwise. */
  brainRoot(): string | null;
  history(chatId: string): Message[];
  /** The user's model, one tool-less call; null when it could not answer. */
  ask(system: string, user: string): Promise<string | null>;
  onPending(): void;
}

/** A path a lesson may cite: inside the folder, never out of it. */
export function linesInside(root: string, rel: string): string[] | null {
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root) + path.sep)) return null;
  try {
    return fs.readFileSync(full, 'utf8').split(/\r?\n/);
  } catch {
    return null;
  }
}

export class LessonHarvester {
  private seen = new Set<string>();
  private pending = new Map<string, PendingLessons>();
  private harvesting = new Set<string>();

  constructor(
    private readonly fleet: HarvestFleet,
    private readonly deps: HarvestDeps,
    private readonly file: string
  ) {
    for (const t of fleet.list()) if (t.landed) this.seen.add(t.id);
    this.load();
    fleet.onChange(() => this.onFleetChange());
  }

  private load(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { pending?: PendingLessons[] };
      for (const p of raw.pending ?? []) {
        if (p && typeof p.taskId === 'string' && Array.isArray(p.lessons)) this.pending.set(p.taskId, p);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn('[lessons] could not read pending lessons:', err instanceof Error ? err.message : String(err));
      }
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ pending: [...this.pending.values()] }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  private onFleetChange(): void {
    for (const t of this.fleet.list()) {
      if (!t.landed || this.seen.has(t.id)) continue;
      this.seen.add(t.id);
      void this.harvest(t);
    }
  }

  /** Read one landed task for lessons. Never throws; a failure is a log line. */
  async harvest(task: { id: string; prompt: string; chatId?: string; landed?: string; worktreePath?: string }): Promise<void> {
    const root = this.deps.brainRoot();
    if (!root || !task.chatId || this.harvesting.has(task.id)) return;
    this.harvesting.add(task.id);
    try {
      const digest = lessonDigest(this.deps.history(task.chatId));
      // A task that changed nothing has nothing to anchor a lesson to.
      if (digest.edits === 0) return;
      const title = task.prompt.split('\n')[0] ?? task.prompt;
      const answer = await this.deps.ask(LESSONS_SYSTEM, buildLessonsPrompt(title, digest.text));
      if (!answer) return;
      // A pushed task's code is in its worktree, a merged one's in the folder.
      const codeRoot = task.landed === 'pushed' && task.worktreePath ? task.worktreePath : root;
      const lessons = verifyLessons(parseLessons(answer), (rel) => linesInside(codeRoot, rel));
      logger.info(`[lessons] ${task.id.slice(0, 8)}: ${lessons.length} lesson(s) kept`);
      if (lessons.length === 0) return;
      this.pending.set(task.id, { taskId: task.id, title, lessons, at: Date.now() });
      this.save();
      this.deps.onPending();
    } catch (err) {
      logger.warn(`[lessons] ${task.id.slice(0, 8)} could not be read:`, err instanceof Error ? err.message : String(err));
    } finally {
      this.harvesting.delete(task.id);
    }
  }

  list(): PendingLessons[] {
    return [...this.pending.values()].sort((a, b) => b.at - a.at);
  }

  /** The accepted lessons, removed from pending; the caller writes them. */
  take(taskId: string, indices: readonly number[]): Array<{ section: 'pitfalls' | 'decisions'; claim: BrainClaim }> {
    const p = this.pending.get(taskId);
    if (!p) return [];
    const picked = indices.flatMap((i) => (Number.isInteger(i) && p.lessons[i] ? [p.lessons[i]!] : []));
    this.pending.delete(taskId);
    this.save();
    this.deps.onPending();
    return picked;
  }
}
