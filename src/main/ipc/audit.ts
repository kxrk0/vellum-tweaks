import { ipcMain, dialog, BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { AuditExporter } from '../audit/exporter';
import type { ChatPersistence } from '../persistence/chat-store';

/**
 * Audit IPC handlers — Phase 25B.
 * ExportSession builds the markdown audit for a given session (or the active one).
 * SaveAs opens a native save dialog and writes the markdown to disk.
 */
export function registerAuditHandlers(
  mainWindow: BrowserWindow,
  chatPersistence: ChatPersistence,
  getCurrentChatId: () => string | null
): void {
  const exporter = new AuditExporter(chatPersistence);

  ipcMain.handle(IPC.Audit.ExportSession, async (_e, sessionId?: string): Promise<string> => {
    const id = sessionId ?? getCurrentChatId() ?? undefined;
    if (!id) return '# No active session';
    const audit = await exporter.exportSession(id);
    return exporter.toMarkdown(audit);
  });

  ipcMain.handle(
    IPC.Audit.SaveAs,
    async (
      _e,
      sessionId?: string
    ): Promise<{ saved: boolean; filePath?: string }> => {
      const id = sessionId ?? getCurrentChatId() ?? undefined;
      if (!id) return { saved: false };

      const audit = await exporter.exportSession(id);
      const defaultName = `audit-${audit.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`;

      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        defaultPath: defaultName,
        filters: [
          { name: 'Markdown', extensions: ['md'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      });
      if (canceled || !filePath) return { saved: false };

      await exporter.saveAs(audit, filePath);
      return { saved: true, filePath };
    }
  );
}
