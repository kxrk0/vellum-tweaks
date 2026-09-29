import { buildCiFixPrompt, buildPrFixPrompt } from '@shared/pr-review-brief';
import type { BackgroundTaskSummary } from '@shared/types';
import type { Turn } from '../stores/chat';
import { useChat } from '../stores/chat';
import { confirm } from '@/components/ConfirmDialog';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from './ipc-error';
import { t } from '@/i18n';

/**
 * `/fix-pr` from the renderer's side: which review it fixes, starting it, and
 * the one publishing step — pushing the finished task to the pull request.
 */

/**
 * The review of pull request `prNumber` the user last read in this chat: the
 * answer to the most recent request for it. A request reads `Review PR #N`
 * while the chat is live (`startPrReview` shows that) and as the full brief
 * once the chat is reloaded from disk, so both are recognised. Null when the
 * chat never reviewed it, or the review produced no text.
 */
export function latestPrReviewFindings(turns: readonly Turn[], prNumber: number): string | null {
  const asked = (text: string): boolean =>
    text.trim() === `Review PR #${prNumber}` || text.startsWith(`Review GitHub pull request #${prNumber} `);
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!;
    if (turn.kind !== 'user' || !asked(turn.turn.text)) continue;
    let answer = '';
    for (let j = i + 1; j < turns.length; j++) {
      const next = turns[j]!;
      if (next.kind === 'user') break;
      if (next.turn.text?.trim()) answer = next.turn.text.trim();
    }
    return answer || null;
  }
  return null;
}

/** Dispatch the fleet task that fixes `prNumber` in a worktree on its head. */
export async function startPrFix(prNumber: number): Promise<void> {
  const findings = latestPrReviewFindings(useChat.getState().turns, prNumber);
  let task: BackgroundTaskSummary;
  try {
    task = await window.api.background.dispatch({
      prompt: buildPrFixPrompt(prNumber, findings),
      mode: 'agent',
      isolate: true,
      autoPr: false,
      pullRequest: prNumber,
    });
  } catch (err) {
    toast.error(unwrapIpcError(err));
    return;
  }
  // A task that could not start (the fetch failed, no worktree) comes back
  // failed rather than thrown; its error is the sentence to show.
  if (task.status === 'failed') {
    toast.error(task.error ?? t('prfix.failed', { n: prNumber }));
    return;
  }
  toast.success(findings ? t('prfix.started', { n: prNumber }) : t('prfix.startedBlind', { n: prNumber }));
  window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
}

/**
 * Dispatch the fleet task that fixes `prNumber`'s failing CI checks, in a
 * worktree on its head. Main reads the failing jobs' logs into the brief.
 */
export async function startCiFix(prNumber: number): Promise<boolean> {
  let task: BackgroundTaskSummary;
  try {
    task = await window.api.background.dispatch({
      prompt: buildCiFixPrompt(prNumber),
      mode: 'agent',
      isolate: true,
      autoPr: false,
      pullRequest: prNumber,
      fixChecks: true,
    });
  } catch (err) {
    toast.error(unwrapIpcError(err));
    return false;
  }
  if (task.status === 'failed') {
    toast.error(task.error ?? t('prfix.failed', { n: prNumber }));
    return false;
  }
  toast.success(t('prfix.ciStarted', { n: prNumber }));
  window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
  return true;
}

/**
 * Push a finished `/fix-pr` task to its pull request, after the user says so:
 * it publishes, so it is asked every time. True when it was pushed.
 */
export async function pushTaskToPullRequest(task: { id: string; pullRequest?: number }): Promise<boolean> {
  const n = task.pullRequest;
  if (!n) return false;
  const ok = await confirm({
    title: t('prfix.pushConfirmTitle', { n }),
    body: t('prfix.pushConfirmBody'),
    confirmLabel: t('prfix.push', { n }),
  });
  if (!ok) return false;
  try {
    const { branch } = await window.api.background.pushToPr(task.id);
    toast.success(t('prfix.pushed', { n, branch }));
    return true;
  } catch (err) {
    toast.error(unwrapIpcError(err));
    return false;
  }
}
