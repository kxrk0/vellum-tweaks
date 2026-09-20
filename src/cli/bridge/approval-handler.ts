/**
 * approval-handler — the terminal's answer to a permission question.
 *
 * `agent.ts` runs its permission check inside
 * `if (this.deps.permissionEngine && tool)`, so a host with no engine is not
 * "permissions turned off", it is the check absent — and `vellum chat` had no
 * engine, which meant `classifyDanger`'s seatbelt (the one that fires EVEN in
 * bypass mode, for catastrophe-class lines like `rm -rf /`) never ran there.
 *
 * `vellum task` and `vellum serve` were given an engine on 2026-09-20 and
 * REFUSE what it flags, because an unattended run has nobody to ask. The REPL
 * was deliberately left bare in that same change, for a real reason: an
 * interactive user cleaning a build directory types `rm -rf build`, which is
 * exactly what the gate catches, and handing them a refusal with no way to
 * say yes removes something they can do today.
 *
 * So the REPL gets the engine together with a way to answer it. This is the
 * queue half, shaped after `diff-handler`, which already holds a write
 * pending until the ink overlay answers.
 *
 * Two things it deliberately does not copy from that handler:
 *
 *  - **No bulk mode.** `apply-all` on diffs is eyeballing one file and
 *    trusting the rest. This gate only fires for catastrophe class —
 *    `classifyDanger` is narrow on purpose, "because a chatty gate teaches
 *    the user to click through it" — so an "allow all" would disarm exactly
 *    the thing that just fired.
 *  - **No remember.** The desktop's "allow & remember" writes an exact-match
 *    rule through `PermissionEngine.getRulesStore()`. The engine built here
 *    has no store behind it, so a remembered answer would have nowhere to go
 *    and would read as a promise the next session breaks.
 */

import crypto from 'node:crypto';
import type { ToolApprovalRequest, ToolApprovalDecision } from '@shared/types';

export type ApprovalRequestIn = Omit<ToolApprovalRequest, 'id'>;

export interface ApprovalHandler {
  /** Called by the agent. Resolves when the user answers, or on teardown. */
  request(payload: ApprovalRequestIn): Promise<ToolApprovalDecision>;
  /** The question on screen, or null. */
  active(): ToolApprovalRequest | null;
  /** How many are waiting, including the active one. */
  pendingCount(): number;
  /** Answer the active question. A no-op when there is none. */
  decideActive(decision: 'allow' | 'deny'): void;
  /** Subscribe to queue changes — fires whenever a question enters or leaves. */
  on(fn: (active: ToolApprovalRequest | null, pendingCount: number) => void): () => void;
  /**
   * End the session: deny everything waiting, and everything that arrives
   * after. A REPL that exits with a question on screen must not leave the
   * agent on a promise nobody will settle, and deny is the only answer that
   * is safe to give on the way out.
   */
  denyAll(): void;
}

interface PendingEntry {
  request: ToolApprovalRequest;
  resolve: (d: ToolApprovalDecision) => void;
}

export function createApprovalHandler(): ApprovalHandler {
  const pending: PendingEntry[] = [];
  const listeners = new Set<(active: ToolApprovalRequest | null, n: number) => void>();
  let closed = false;

  function notify(): void {
    const active = pending[0]?.request ?? null;
    const n = pending.length;
    for (const fn of listeners) {
      try {
        fn(active, n);
      } catch {
        /* listener errors must not break the queue */
      }
    }
  }

  return {
    request(payload: ApprovalRequestIn): Promise<ToolApprovalDecision> {
      const id = crypto.randomUUID();
      if (closed) return Promise.resolve({ id, decision: 'deny' });
      return new Promise<ToolApprovalDecision>((resolve) => {
        pending.push({ request: { id, ...payload }, resolve });
        notify();
      });
    },

    active(): ToolApprovalRequest | null {
      return pending[0]?.request ?? null;
    },

    pendingCount(): number {
      return pending.length;
    },

    decideActive(decision: 'allow' | 'deny'): void {
      const entry = pending.shift();
      if (!entry) return;
      entry.resolve({ id: entry.request.id, decision });
      notify();
    },

    on(fn: (active: ToolApprovalRequest | null, n: number) => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    denyAll(): void {
      closed = true;
      while (pending.length > 0) {
        const e = pending.shift()!;
        e.resolve({ id: e.request.id, decision: 'deny' });
      }
      notify();
    },
  };
}
