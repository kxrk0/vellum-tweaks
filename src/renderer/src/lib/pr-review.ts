import { buildPrReviewPrompt } from '@shared/pr-review-brief';
import { host } from './host';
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
