import type { SentinelHeldCode, SentinelProposal } from '@shared/types';
import type { TranslationKey } from '@/i18n';

/**
 * Why the sentinel left something for the user, in the reader's language.
 * Main records a code and its detail (the paths, the skip reason, git's own
 * words); the English sentence beside them is for logs and for a proposal
 * stored before codes existed, which is shown as it was written.
 */

const HELD_KEY: Record<SentinelHeldCode, TranslationKey> = {
  'pull-request': 'sentinel.heldPullRequest',
  'never-touch': 'sentinel.heldNeverTouch',
  'not-green': 'sentinel.heldNotGreen',
  'checks-not-run': 'sentinel.heldChecksNotRun',
  'checks-not-passed': 'sentinel.heldChecksNotPassed',
  'nothing-changed': 'sentinel.heldNothingChanged',
  'finish-failed': 'sentinel.heldFinishFailed',
  'start-failed': 'sentinel.heldStartFailed',
};

export type HeldFacts = Pick<SentinelProposal, 'held' | 'heldCode' | 'heldDetail'>;

export function heldSentence(p: HeldFacts, tt: (key: TranslationKey, vars?: Record<string, string | number>) => string): string | null {
  if (p.heldCode) return tt(HELD_KEY[p.heldCode], { detail: p.heldDetail ?? '' });
  return p.held ?? null;
}
