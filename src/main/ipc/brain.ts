import { ipcMain, type BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { BrainBuildEstimate, BrainBuildReport, BrainSectionId, BrainSectionView, BrainStatus, PendingLessons } from '@shared/types';
import type { LessonHarvester } from '../brain/lesson-harvester';
import type { BrainStore } from '../brain/brain-store';
import { logger } from '../core/logger';

/**
 * The project brain's four verbs.
 *
 * Build is the only one that costs anything, and it is the only one the user
 * presses a button for — nothing here runs on a timer. Refresh is cheap
 * (reads the anchored lines back) and is safe to call whenever the workspace
 * settles.
 *
 * Every verb narrates itself to the main log (`userData/logs/main.log`).
 * A build reads the repository and spends a turn of the user's model, and
 * until it finishes the only thing on screen is one line saying it is
 * working; when it goes wrong, or goes slowly, the log is the only place that
 * can say which of the five sections it was on. `[brain]` is the tag to
 * follow.
 */
export function registerBrainHandlers(store: BrainStore, mainWindow: BrowserWindow): void {
  const broadcast = async (): Promise<void> => {
    if (mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(IPC.Brain.Changed, await store.status());
  };

  // Every panel mount and every change asks for the status, so the line is
  // written when the answer CHANGES: the log held it ten times in twenty
  // seconds with the same numbers (main.log, 2026-09-30).
  let lastStatusLine = '';
  ipcMain.handle(IPC.Brain.Status, async (): Promise<BrainStatus> => {
    const status = await store.status();
    const line =
      `[brain] status — ${status.exists ? status.sections.map((s) => `${s.section}:${s.claims}`).join(' ') : 'not built'}` +
      (status.staleTotal ? ` · ${status.staleTotal} stale` : '');
    if (line !== lastStatusLine) logger.info(line);
    lastStatusLine = line;
    return status;
  });

  ipcMain.handle(IPC.Brain.Read, (): Promise<BrainSectionView[]> => store.read());

  ipcMain.handle(IPC.Brain.RemoveClaim, async (_e, section: unknown, text: unknown): Promise<boolean> => {
    if (typeof section !== 'string' || typeof text !== 'string') throw new Error('Removing a note needs its section and its text.');
    const removed = await store.removeClaim(section as BrainSectionId, text);
    if (removed) {
      logger.info(`[brain] removed a claim from ${section}`);
      await broadcast();
    }
    return removed;
  });

  ipcMain.handle(IPC.Brain.AddNote, async (_e, section: unknown, text: unknown, at?: unknown): Promise<number> => {
    if (section !== 'pitfalls' && section !== 'decisions') throw new Error('A note of your own is a pitfall or a decision.');
    if (typeof text !== 'string') throw new Error('Write the note first.');
    const where = at && typeof at === 'object' ? (at as { path?: unknown; line?: unknown }) : null;
    const anchor = where && typeof where.path === 'string' && typeof where.line === 'number' ? { path: where.path, line: where.line } : undefined;
    const added = await store.addNote(section, text, anchor);
    logger.info(`[brain] note added to ${section}${anchor ? ` at ${anchor.path}:${anchor.line}` : ''}`);
    await broadcast();
    return added;
  });

  ipcMain.handle(IPC.Brain.Estimate, async (): Promise<BrainBuildEstimate> => {
    const estimate = await store.estimate();
    logger.info(
      `[brain] estimate — ${estimate.targets.length} files, ~${estimate.approxInputTokens} tokens, ` +
        `${estimate.model ?? 'no model (deterministic only)'}`
    );
    return estimate;
  });

  ipcMain.handle(IPC.Brain.Build, async (): Promise<BrainBuildReport> => {
    const started = Date.now();
    logger.info('[brain] build — starting');
    try {
      const report = await store.build();
      const claims = report.sections.reduce((sum, s) => sum + s.claims, 0);
      logger.info(
        `[brain] build — done in ${Math.round((Date.now() - started) / 1000)}s · ${claims} entries · ` +
          report.sections.map((s) => `${s.section}:${s.claims}`).join(' ') +
          (report.deterministicOnly
            ? ' · deterministic only'
            : ` · distilled on ${report.model}, ${report.kept}/${report.offered} claims anchored`)
      );
      await broadcast();
      return report;
    } catch (err) {
      logger.error('[brain] build — FAILED:', err instanceof Error ? err.message : err);
      throw err;
    }
  });

  ipcMain.handle(IPC.Brain.Refresh, async () => {
    const result = await store.refresh();
    logger.info(
      `[brain] refresh — ${result.reanchored} re-anchored, ${result.stale} newly stale, ${result.cleared} cleared`
    );
    await broadcast();
    return result;
  });
}

/**
 * Lessons from landed tasks. Accepting writes the chosen claims into their
 * sections and drops the rest; accepting none is how a proposal is dismissed.
 */
export function registerLessonHandlers(harvester: LessonHarvester, store: BrainStore, mainWindow: BrowserWindow): void {
  ipcMain.handle(IPC.Brain.PendingLessons, (): PendingLessons[] => harvester.list());
  ipcMain.handle(IPC.Brain.AcceptLessons, async (_e, taskId: unknown, indices: unknown): Promise<number> => {
    if (typeof taskId !== 'string' || !Array.isArray(indices)) throw new Error('Name the task and the lessons to keep.');
    const picked = harvester.take(taskId, indices.filter((i): i is number => typeof i === 'number'));
    let added = 0;
    for (const section of ['pitfalls', 'decisions'] as const) {
      const claims = picked.filter((p) => p.section === section).map((p) => p.claim);
      if (claims.length) added += await store.appendClaims(section, claims);
    }
    logger.info(`[brain] lessons — ${added} added from ${taskId.slice(0, 8)}`);
    if (added > 0 && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.Brain.Changed, await store.status());
    return added;
  });
}
