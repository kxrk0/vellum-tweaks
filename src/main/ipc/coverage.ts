import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { CoverageParser } from '../coverage/parser';
import type { WorkspaceService } from '../workspace/service';
import type { FileCoverage } from '@shared/types';

const parser = new CoverageParser();

/**
 * Coverage IPC handlers.
 * GetFileCoverage: parse the latest report and return per-file data for one path.
 */
export function registerCoverageHandlers(workspace: WorkspaceService): void {
  ipcMain.handle(
    IPC.Coverage.GetFileCoverage,
    async (_e, filePath: string): Promise<FileCoverage | null> => {
      const root = workspace.getRoot();
      if (!root) return null;

      const all = await parser.parseLatest(root).catch(() => null);
      if (!all) return null;

      // Match by path suffix to handle both absolute and relative paths from
      // different coverage report formats.
      const norm = filePath.replace(/\\/g, '/');
      const match = all.find(
        (f) =>
          f.path.replace(/\\/g, '/') === norm ||
          norm.endsWith(f.path.replace(/\\/g, '/')) ||
          f.path.replace(/\\/g, '/').endsWith(norm)
      );
      return match ?? null;
    }
  );
}
