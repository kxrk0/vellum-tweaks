/**
 * diff-handler — how a headless host answers the agent's diff queue.
 *
 * The desktop shows every write in its `DiffApprovalQueue`; `vellum serve`
 * and `vellum task` have no one to show it to.
 */

/**
 * The answer to a write when nobody is there to give one. The permission
 * engine has already let the write through — refusing is its job — so it is
 * applied, except in ask mode, which writes nothing. Left to a prompt, a
 * runner's write waited for a y/N no one could type, and its turn hung until
 * the wall clock.
 */
export function unattendedDiffDecision(mode: string): 'apply' | 'reject' {
  return mode === 'ask' ? 'reject' : 'apply';
}
