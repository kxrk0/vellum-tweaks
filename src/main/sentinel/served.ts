import type { BackgroundManager } from '../background/manager';
import { taskSummary } from '../background/manager';
import { ghPullRequestWatch } from '../automations/pr-watch';
import { promptMapAt } from '../brain/brain-store';
import { RUNNER_MERGE_REFUSAL, type ServedSentinel } from '../api-server/sentinel-routes';
import { logger } from '../core/logger';
import { proposalDispatch } from './dispatch';
import { changedFilesOf } from './proposals';
import { RepoSentinel } from './sentinel';
import { gatherSignals, gitSignalSources } from './signals';
import { SentinelStore } from './store';

type SentinelFleet = Pick<BackgroundManager, 'askModel' | 'dispatch' | 'list' | 'taskDiff' | 'openPRFor' | 'onChange'>;

/**
 * The sentinel `vellum serve` keeps: the desktop's `RepoSentinel` over the
 * runner's own fleet, so the patrol happens on the machine that stays on.
 *
 * Two things differ from the desktop, both because a runner's checkout is
 * where its next task starts from: every task needs a worktree
 * (`requireWorktree`), and nothing is merged into the checkout — a green task
 * finishes as a pull request or waits (`RUNNER_MERGE_REFUSAL`, refused at
 * save, and again at landing if a hand-edited file asks for it). Nobody is at
 * this machine to notify, so a new proposal is a log line; the desktop sees
 * it on its next poll.
 */
export function serveSentinel(fleet: SentinelFleet, root: string | null, storeFile: string): { sentinel: ServedSentinel; stop(): void } {
  const store = new SentinelStore(storeFile);
  if (store.loadFailure) logger.warn('[sentinel]', store.loadFailure);
  const signalSources = gitSignalSources(ghPullRequestWatch);
  const sentinel = new RepoSentinel({
    store,
    signals: (r, looksAt) => gatherSignals(r, signalSources, () => promptMapAt(r), looksAt),
    ask: (system, user) => fleet.askModel(system, user),
    dispatch: (_r, p, brief) => fleet.dispatch({ ...proposalDispatch(p, brief), requireWorktree: true }),
    tasks: () => fleet.list().map(taskSummary),
    changedFiles: async (id) => changedFilesOf((await fleet.taskDiff(id)).diff),
    merge: async () => {
      throw new Error(RUNNER_MERGE_REFUSAL);
    },
    openPr: (id) => fleet.openPRFor(id),
    // Nobody works at a runner's keyboard: it never waits for a user.
    holdOff: async () => null,
    sendToRunner: async () => {
      throw new Error('A runner starts its own proposals; it does not send them to another runner.');
    },
    proposed: (list) => logger.info(`[sentinel] ${list.length} new proposal(s): ${list.map((p) => p.title).join(' | ')}`),
  });
  sentinel.setWorkspaceRoot(root);
  sentinel.start();
  const off = fleet.onChange(() => void sentinel.onTasksChanged());
  return {
    sentinel: {
      view: () => sentinel.view(),
      save: (raw) =>
        raw && typeof raw === 'object' && (raw as { finish?: unknown }).finish === 'merge'
          ? { ok: false, reason: RUNNER_MERGE_REFUSAL }
          : sentinel.save(raw),
      patrol: () => sentinel.patrol(),
      start: (id, edit) => sentinel.startProposal(id, edit),
      dismiss: (id, reason) => sentinel.dismiss(id, reason),
      unmute: (source) => sentinel.unmute(source),
    },
    stop: () => {
      off();
      sentinel.stop();
    },
  };
}
