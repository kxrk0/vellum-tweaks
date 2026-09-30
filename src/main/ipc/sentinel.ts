import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SentinelDismissReason, SentinelSaveResult, SentinelSource, SentinelView } from '@shared/types';
import type { RepoSentinel } from '../sentinel/sentinel';

const DISMISS_REASONS: readonly SentinelDismissReason[] = ['not-needed', 'wrong', 'later'];
const SOURCES: readonly SentinelSource[] = ['goal', 'issue', 'checks', 'marker'];

/**
 * The Sentinel namespace: the bound project's goal, its settings, and what
 * the user does with a proposal. Every verb answers with the fresh view, and
 * `IPC.Sentinel.Changed` carries it when a patrol or a task moves it.
 */
export function registerSentinelHandlers(sentinel: RepoSentinel): void {
  ipcMain.handle(IPC.Sentinel.Get, (): SentinelView => sentinel.view());

  ipcMain.handle(IPC.Sentinel.Save, (_e, config: unknown): SentinelSaveResult => sentinel.save(config));

  ipcMain.handle(IPC.Sentinel.PatrolNow, (): Promise<SentinelView> => sentinel.patrol());

  ipcMain.handle(IPC.Sentinel.Start, (_e, id: unknown): Promise<SentinelView> => {
    if (typeof id !== 'string') throw new Error('Start needs the proposal id.');
    return sentinel.startProposal(id);
  });

  ipcMain.handle(IPC.Sentinel.Dismiss, (_e, id: unknown, reason: unknown): SentinelView => {
    if (typeof id !== 'string') throw new Error('Dismiss needs the proposal id.');
    if (!DISMISS_REASONS.includes(reason as SentinelDismissReason)) throw new Error(`A reason is one of ${DISMISS_REASONS.join(', ')}.`);
    return sentinel.dismiss(id, reason as SentinelDismissReason);
  });

  ipcMain.handle(IPC.Sentinel.Unmute, (_e, source: unknown): SentinelView => {
    if (!SOURCES.includes(source as SentinelSource)) throw new Error(`A source is one of ${SOURCES.join(', ')}.`);
    return sentinel.unmute(source as SentinelSource);
  });
}
