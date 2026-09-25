import { buildLocalReviewPrompt, buildPrReviewPrompt } from '@shared/pr-review-brief';
import { host } from './host';
import { CHANGES_SCOPE, buildReviewNotesMessage, notesIn, useReviewNotes } from '../stores/review-notes';
import { useChat } from '../stores/chat';

/**
 * Start a pull-request review in the conversation. The one door for both
 * `/review-pr` and the PR panel's AI Review: the user's bubble says what was
 * asked, and the agent gets the brief.
 */
export function startPrReview(prNumber: number): void {
  useChat.getState().appendUserTurn(`Review PR #${prNumber}`);
  host.send({ type: 'send-message', text: buildPrReviewPrompt(prNumber) });
}

/**
 * Start a review of local work: the uncommitted tree with no `base`, the
 * branch since `base` with one. `/review` and the Changes panel's Review both
 * come through here. Throws on a ref the brief refuses, before anything is
 * sent.
 */
export function startLocalReview(base: string | null): void {
  const brief = buildLocalReviewPrompt(base);
  useChat.getState().appendUserTurn(base ? `Review changes since ${base}` : 'Review uncommitted changes');
  host.send({ type: 'send-message', text: brief });
}

/**
 * Hand the Changes panel's line notes to the agent as one review, and clear
 * them: once sent they are the conversation's, not the panel's.
 */
export function sendReviewNotes(): void {
  const notes = notesIn(useReviewNotes.getState().notes, CHANGES_SCOPE);
  if (notes.length === 0) return;
  const message = buildReviewNotesMessage(notes);
  useChat.getState().appendUserTurn(message);
  host.send({ type: 'send-message', text: message });
  useReviewNotes.getState().clear(CHANGES_SCOPE);
}
