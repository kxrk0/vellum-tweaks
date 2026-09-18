import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SnapshotStore } from '../snapshots/store';
import type { SnapshotSummary, FileChangeSummary } from '@shared/types';

function toSummary(s: import('../snapshots/store').Snapshot): SnapshotSummary {
  return {
    id: s.id,
    chatId: s.chatId,
    turnIndex: s.turnIndex,
    kind: s.kind,
    ts: s.ts,
    fileCount: Object.keys(s.manifest).length,
    size: s.size,
    workspaceRoot: s.workspaceRoot
  };
}

export function registerSnapshotHandlers(
  store: SnapshotStore,
  getCurrentChatId: () => string | null
): void {
  ipcMain.handle(IPC.Snapshots.List, (_e, chatId: string): SnapshotSummary[] => {
    return store.list(chatId).map(toSummary);
  });

  ipcMain.handle(IPC.Snapshots.Get, (_e, id: string): SnapshotSummary | null => {
    const s = store.get(id);
    return s ? toSummary(s) : null;
  });

  ipcMain.handle(IPC.Snapshots.Capture, async (_e, chatId: string): Promise<SnapshotSummary> => {
    const snap = await store.capture(chatId, Date.now());
    return toSummary(snap);
  });

  ipcMain.handle(
    IPC.Snapshots.Restore,
    async (_e, snapshotId: string): Promise<{ restored: number; deleted: number }> => {
      return store.restore(snapshotId);
    }
  );

  ipcMain.handle(
    IPC.Snapshots.Compare,
    (_e, snapshotIdA: string, snapshotIdB: string): FileChangeSummary[] => {
      return store.compare(snapshotIdA, snapshotIdB);
    }
  );

  // Suppress unused-variable warning — getCurrentChatId kept for future use
  // (e.g. a "capture current" convenience that auto-resolves the chat id).
  void getCurrentChatId;
}
