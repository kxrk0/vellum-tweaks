import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { truncateToolOutput, exceedsBudget, TOOL_RESULT_MAX_LINES } from './trim-output';

/**
 * Managed storage for tool output that overflows the context budget.
 *
 * Trimming alone loses information: a `read_file` on a 500 KB log or a wide
 * grep gets cut to head+tail, and the hidden middle is simply gone — the model
 * can only guess at a narrower query and try again. Here the full text is
 * written to disk first, and the trimmed preview names the file, so the model
 * can go get the part it needs instead of re-running the expensive call.
 *
 * The files live in userData, outside any workspace, and are reachable through
 * the `//tool-output/<file>` pseudo-path that WorkspaceService resolves for
 * READS only. That mount is deliberately narrow: one fixed directory, one
 * filename shape, no listing, no writes.
 */

/** Re-exported so callers and tests read the budget from one definition. */
export const MAX_LINES = TOOL_RESULT_MAX_LINES;
/** Pseudo-path prefix the model uses to read a saved file back. */
export const MOUNT = 'tool-output';
/** Saved output older than this is swept. Long enough to survive a session. */
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const FILE_PREFIX = 'tool_';

export interface BoundOutput {
  /** What goes back to the model. */
  content: string;
  /** Pseudo-path of the full text, when it was written. */
  outputPath?: string;
}

/** Does this result need to be written out at all? Same test that trims it. */
export const overflows = exceedsBudget;

export class ToolOutputStore {
  constructor(private readonly dir: string) {}

  static default(): ToolOutputStore {
    return new ToolOutputStore(path.join(app.getPath('userData'), MOUNT));
  }

  get directory(): string {
    return this.dir;
  }

  /**
   * Trim a result to the context budget, saving the full text first when it
   * overflows. The preview keeps trim-output's line accounting — which lines
   * are hidden is the useful part — and adds where to find the rest.
   *
   * A failed write is not an error worth failing the tool call over: the
   * caller still gets a correct (if lossy) preview.
   */
  async bound(content: string, toolCallId: string): Promise<BoundOutput> {
    if (!overflows(content)) return { content };
    // Over budget is not the same as worth trimming: a result that breaks the
    // line cap while sitting inside the character cap gets handed back whole,
    // and there is nothing to save a copy of.
    if (truncateToolOutput(content) === content) return { content };

    let outputPath: string | undefined;
    try {
      const file = `${FILE_PREFIX}${Date.now().toString(36)}_${sanitiseId(toolCallId)}.txt`;
      await fs.mkdir(this.dir, { recursive: true });
      await fs.writeFile(path.join(this.dir, file), content, 'utf-8');
      outputPath = `//${MOUNT}/${file}`;
    } catch {
      // Disk full, permissions, a racing sweep — the preview still stands.
    }

    const hint = outputPath
      ? `The FULL output was saved: read_file "${outputPath}" to see any part of it (start_line/end_line work).`
      : undefined;
    return { content: truncateToolOutput(content, hint), ...(outputPath ? { outputPath } : {}) };
  }

  /** Delete saved output past the retention window. Best-effort. */
  async sweep(now = Date.now()): Promise<number> {
    let removed = 0;
    let entries: string[];
    try {
      entries = await fs.readdir(this.dir);
    } catch {
      return 0; // nothing written yet
    }
    for (const entry of entries) {
      if (!entry.startsWith(FILE_PREFIX)) continue;
      const file = path.join(this.dir, entry);
      try {
        const stat = await fs.stat(file);
        if (now - stat.mtimeMs < RETENTION_MS) continue;
        await fs.rm(file, { force: true });
        removed++;
      } catch {
        // Gone already, or locked — either way, not ours to worry about.
      }
    }
    return removed;
  }
}

/** Keep a tool_use id usable as a filename without losing its identity. */
function sanitiseId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'anon';
}
