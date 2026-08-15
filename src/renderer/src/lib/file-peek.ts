/**
 * Open a file from anywhere — tool cards, diagnostics rows, search results —
 * without importing the editor.
 *
 * This used to raise a read-only modal in the middle of the conversation: it
 * covered the message you opened the file FOR, and any edit had to go back
 * through the agent. Requests now land in the rail editor, beside the chat,
 * in a tab that can be edited and saved.
 *
 * Absolute paths are normalised against the workspace root before dispatch
 * so callers can pass whatever the tool output carried (eslint reports
 * absolute paths, tsc/search report workspace-relative ones).
 */

export const FILE_PEEK_EVENT = 'vlm:peek-file';

export interface FilePeekRequest {
  /** Workspace-relative path (POSIX or Windows separators accepted). */
  path: string;
  /** 1-based line to scroll to and highlight. */
  line?: number;
}

/** Strip the workspace root off an absolute path; pass through relative ones.
 *  Returns null when the path is absolute but outside the workspace. */
export function toWorkspaceRelative(rawPath: string, workspaceRoot: string | null): string | null {
  const norm = rawPath.replace(/\\/g, '/');
  const isAbsolute = /^([a-zA-Z]:\/|\/)/.test(norm);
  if (!isAbsolute) return norm;
  if (!workspaceRoot) return null;
  const root = workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const lowerNorm = norm.toLowerCase();
  const lowerRoot = root.toLowerCase();
  if (lowerNorm === lowerRoot) return null;
  if (lowerNorm.startsWith(lowerRoot + '/')) return norm.slice(root.length + 1);
  return null;
}

export function peekFile(path: string, line?: number): void {
  window.dispatchEvent(
    new CustomEvent<FilePeekRequest>(FILE_PEEK_EVENT, {
      detail: { path, ...(line != null && line > 0 ? { line } : {}) },
    })
  );
}
