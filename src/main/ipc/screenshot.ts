import { ipcMain, app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { IPC } from '@shared/ipc-channels';

/**
 * Read one captured screenshot back at full resolution.
 *
 * The transcript card shows the ≤1200px JPEG the model was budgeted, because
 * that is what rides in the event. Opening a card should show what was
 * actually captured — and the renderer cannot reach it with a `file://` URL,
 * since the production CSP is `img-src 'self' data: blob:` and widening it to
 * `file:` so a thumbnail can be enlarged would let any injected `<img>` render
 * an arbitrary local file. So the bytes come through here instead, on demand,
 * only when a reader opens one.
 *
 * The path is confined to the app's own screenshots directory. It arrives from
 * a tool result that the model's output can influence, so it is checked rather
 * than trusted: resolved, then required to sit under that directory with a
 * separator boundary, so `screenshots-other/` cannot pass for `screenshots/`.
 */
export function registerScreenshotHandlers(): void {
  ipcMain.handle(IPC.Screenshot.Read, async (_e, absPath: unknown): Promise<string | null> => {
    if (typeof absPath !== 'string' || !absPath) return null;
    const dir = path.resolve(app.getPath('userData'), 'screenshots');
    const resolved = path.resolve(absPath);
    if (resolved !== dir && !resolved.startsWith(dir + path.sep)) return null;
    try {
      const bytes = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      const type = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
      return `data:${type};base64,${bytes.toString('base64')}`;
    } catch {
      // Swept, moved, or never written — the card keeps its inline copy.
      return null;
    }
  });
}
