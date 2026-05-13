/**
 * breakpoint-store.ts — persistent breakpoint set per workspace.
 *
 * Stored at: userData/debug-breakpoints/<workspace-hash>.json
 * Shape: Record<filePath, Breakpoint[]>
 *
 * All mutations are synchronous in-memory; flush() writes to disk.
 * Reads on workspace open via load().
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { app } from 'electron';
import type { Breakpoint } from '@shared/types';

function workspaceHash(workspaceRoot: string): string {
  return crypto.createHash('sha1').update(workspaceRoot).digest('hex').slice(0, 12);
}

function storePath(workspaceRoot: string): string {
  const dir = path.join(app.getPath('userData'), 'debug-breakpoints');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${workspaceHash(workspaceRoot)}.json`);
}

export class BreakpointStore {
  /** filePath → Breakpoint[] */
  private data = new Map<string, Breakpoint[]>();
  private filePath = '';

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  load(workspaceRoot: string): void {
    this.filePath = storePath(workspaceRoot);
    this.data.clear();
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, Breakpoint[]>;
      for (const [fp, bps] of Object.entries(parsed)) {
        this.data.set(fp, bps);
      }
    } catch {
      // File not found or malformed — start fresh.
    }
  }

  private flush(): void {
    if (!this.filePath) return;
    try {
      const obj: Record<string, Breakpoint[]> = {};
      for (const [fp, bps] of this.data) {
        obj[fp] = bps;
      }
      fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Non-fatal — breakpoints will just reset on next open.
    }
  }

  // ── Query ─────────────────────────────────────────────────────────────────

  /** All breakpoints across all files. */
  getAll(): Breakpoint[] {
    const all: Breakpoint[] = [];
    for (const bps of this.data.values()) {
      all.push(...bps);
    }
    return all;
  }

  /** Breakpoints for a specific file path. */
  getForFile(filePath: string): Breakpoint[] {
    return this.data.get(filePath) ?? [];
  }

  /** All file paths that have at least one breakpoint. */
  getFiles(): string[] {
    return Array.from(this.data.keys());
  }

  // ── Mutation ──────────────────────────────────────────────────────────────

  /**
   * Replace all breakpoints for a file.
   * Pass an empty array to clear the file's breakpoints.
   */
  setForFile(filePath: string, breakpoints: Breakpoint[]): void {
    if (breakpoints.length === 0) {
      this.data.delete(filePath);
    } else {
      this.data.set(filePath, breakpoints);
    }
    this.flush();
  }

  /**
   * Update the `verified` flag on existing breakpoints after the adapter
   * confirms them (post setBreakpoints response).
   */
  updateVerified(filePath: string, updates: Array<{ line: number; verified: boolean }>): void {
    const bps = this.data.get(filePath);
    if (!bps) return;
    for (const upd of updates) {
      const bp = bps.find((b) => b.line === upd.line);
      if (bp) bp.verified = upd.verified;
    }
    this.flush();
  }

  /** Toggle enable/disable on a single breakpoint by file+line. */
  toggleEnabled(filePath: string, line: number): Breakpoint | null {
    const bps = this.data.get(filePath);
    if (!bps) return null;
    const bp = bps.find((b) => b.line === line);
    if (!bp) return null;
    bp.enabled = !bp.enabled;
    this.flush();
    return bp;
  }

  /** Remove a single breakpoint by file+line. */
  remove(filePath: string, line: number): void {
    const bps = this.data.get(filePath);
    if (!bps) return;
    const next = bps.filter((b) => b.line !== line);
    if (next.length === 0) {
      this.data.delete(filePath);
    } else {
      this.data.set(filePath, next);
    }
    this.flush();
  }

  /** Clear all breakpoints for all files. */
  clear(): void {
    this.data.clear();
    this.flush();
  }
}
