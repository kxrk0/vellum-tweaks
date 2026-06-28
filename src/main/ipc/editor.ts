import { ipcMain } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { IPC } from '@shared/ipc-channels';
import { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import type { EditorOpenedFile } from '@shared/types';

// ============================================================
// Language detection — mirrors renderer's detectLanguage
// ============================================================

function detectLanguage(filename: string): string {
  const ext = filename.includes('.')
    ? filename.split('.').pop()!.toLowerCase()
    : '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    mts: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    jsonc: 'json',
    md: 'markdown',
    mdx: 'markdown',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    less: 'less',
    py: 'python',
    rs: 'rust',
    go: 'go',
    java: 'java',
    kt: 'kotlin',
    swift: 'swift',
    c: 'c',
    cpp: 'cpp',
    cc: 'cpp',
    h: 'cpp',
    cs: 'csharp',
    rb: 'ruby',
    sh: 'shell',
    bash: 'shell',
    zsh: 'shell',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'ini',
    ini: 'ini',
    env: 'ini',
    sql: 'sql',
    graphql: 'graphql',
    gql: 'graphql',
    xml: 'xml',
    svg: 'xml',
    vue: 'html',
    svelte: 'html'
  };
  return map[ext] ?? 'plaintext';
}

const MAX_EDITABLE_BYTES = 1_000_000; // 1 MB
const TRUNCATION_MARKER = '\n\n[... file truncated — too large to display in full ...]';

// ============================================================
// Handler registration
// ============================================================

export function registerEditorHandlers(workspace: WorkspaceService): void {
  ipcMain.handle(IPC.Editor.OpenFile, async (_e, relPath: string): Promise<EditorOpenedFile> => {
    try {
      const absPath = workspace.resolvePath(relPath);
      const stat = await fs.stat(absPath);
      const readOnly = stat.size > MAX_EDITABLE_BYTES;

      let content: string;
      if (readOnly) {
        // Read only the first MAX_EDITABLE_BYTES to keep the renderer responsive.
        const fd = await fs.open(absPath);
        const buf = Buffer.alloc(MAX_EDITABLE_BYTES);
        const { bytesRead } = await fd.read(buf, 0, MAX_EDITABLE_BYTES, 0);
        await fd.close();
        content = buf.slice(0, bytesRead).toString('utf-8') + TRUNCATION_MARKER;
      } else {
        content = await workspace.readFile(relPath);
      }

      const basename = path.basename(relPath);
      const language = detectLanguage(basename);

      logger.info(`Editor opened: ${relPath} (${language}${readOnly ? ', readOnly' : ''})`);

      return {
        path: relPath,
        content,
        language,
        readOnly
      };
    } catch (err) {
      logger.error(`Editor.OpenFile failed for "${relPath}":`, err);
      throw err;
    }
  });

  ipcMain.handle(IPC.Editor.SaveFile, async (_e, relPath: string, content: string): Promise<void> => {
    try {
      await workspace.writeFile(relPath, content);
      logger.info(`Editor saved: ${relPath}`);
    } catch (err) {
      logger.error(`Editor.SaveFile failed for "${relPath}":`, err);
      throw err;
    }
  });
}
