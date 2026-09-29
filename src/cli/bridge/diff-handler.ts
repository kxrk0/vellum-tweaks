/**
 * diff-handler — terminal-side counterpart to the renderer's
 * `DiffApprovalQueue`. The agent calls `request()` from a write
 * tool; we hold the promise pending until the user picks `apply`,
 * `reject`, or `edit` from the Ink `DiffPrompt` overlay.
 *
 * Bulk mode (`apply-all` / `reject-all`) drains the queue without
 * surfacing further prompts — handy when the agent stages 5+ files
 * and the user has already eyeballed the first one.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// The shared union, not a second copy of it.
export type { DiffDecision } from '@shared/types';
import type { DiffDecision } from '@shared/types';

export interface DiffRequestIn {
  path: string;
  current: string;
  proposed: string;
  reason?: string;
  kind: 'create' | 'overwrite' | 'patch';
}

export interface DiffRequest extends DiffRequestIn {
  id: string;
}

export interface DiffResponse {
  id: string;
  decision: DiffDecision;
  edited?: string;
}

/**
 * The answer to a write when nobody is there to give one: `vellum task` and
 * `vellum serve`. The permission engine has already let the write through —
 * refusing is its job — so it is applied, except in ask mode, which writes
 * nothing. Left to the prompt below, a runner's write waited for a y/N no one
 * could type, and its turn hung until the wall clock.
 */
export function unattendedDiffDecision(mode: string): 'apply' | 'reject' {
  return mode === 'ask' ? 'reject' : 'apply';
}

type BulkMode = 'none' | 'apply-all' | 'reject-all';

interface PendingEntry {
  request: DiffRequest;
  resolve: (r: DiffResponse) => void;
}

export interface DiffHandler {
  /** Tool callback — used by the agent's diff-queue stub. */
  request(payload: DiffRequestIn): Promise<DiffResponse>;
  /** Returns the currently surfaced (head-of-queue) request, or null. */
  active(): DiffRequest | null;
  /** Returns total pending count, including the active one. */
  pendingCount(): number;
  /** Resolve the active request with a user decision. */
  decideActive(decision: DiffDecision, edited?: string): void;
  /** Drain remaining requests with the given decision (bulk apply/reject). */
  bulkDecide(decision: 'apply' | 'reject'): void;
  /** Subscribe to queue changes — fires whenever a request enters or leaves. */
  on(fn: (active: DiffRequest | null, pendingCount: number) => void): () => void;
  /** Spawn $EDITOR on a temp file populated with `proposed`. Returns the
   *  edited contents (or null if the user closed the editor without saving). */
  editInExternalEditor(req: DiffRequest): string | null;
}

export function createDiffHandler(): DiffHandler {
  const pending: PendingEntry[] = [];
  const listeners = new Set<(active: DiffRequest | null, n: number) => void>();
  let bulk: BulkMode = 'none';

  function notify(): void {
    const active = pending[0]?.request ?? null;
    const n = pending.length;
    for (const fn of listeners) {
      try {
        fn(active, n);
      } catch {
        /* listener errors don't break the queue */
      }
    }
  }

  return {
    request(payload: DiffRequestIn): Promise<DiffResponse> {
      const id = crypto.randomUUID();

      if (bulk === 'apply-all') {
        return Promise.resolve({ id, decision: 'apply' });
      }
      if (bulk === 'reject-all') {
        return Promise.resolve({ id, decision: 'reject' });
      }

      return new Promise<DiffResponse>((resolve) => {
        const request: DiffRequest = { id, ...payload };
        pending.push({ request, resolve });
        notify();
      });
    },

    active(): DiffRequest | null {
      return pending[0]?.request ?? null;
    },

    pendingCount(): number {
      return pending.length;
    },

    decideActive(decision: DiffDecision, edited?: string): void {
      const entry = pending.shift();
      if (!entry) return;
      entry.resolve({ id: entry.request.id, decision, edited });
      notify();
    },

    bulkDecide(decision: 'apply' | 'reject'): void {
      bulk = decision === 'apply' ? 'apply-all' : 'reject-all';
      // Drain everything currently queued.
      while (pending.length > 0) {
        const e = pending.shift()!;
        e.resolve({ id: e.request.id, decision });
      }
      notify();
    },

    on(fn): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },

    editInExternalEditor(req: DiffRequest): string | null {
      const editor =
        process.env['EDITOR'] ??
        (process.platform === 'win32' ? 'notepad' : 'nano');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vellum-cli-edit-'));
      const tmpFile = path.join(tmpDir, path.basename(req.path));
      try {
        fs.writeFileSync(tmpFile, req.proposed, 'utf8');
        // stdio: 'inherit' so the editor takes over the terminal.
        const result = spawnSync(editor, [tmpFile], { stdio: 'inherit' });
        if (result.status !== 0) return null;
        return fs.readFileSync(tmpFile, 'utf8');
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* best-effort cleanup */
        }
      }
    },
  };
}
