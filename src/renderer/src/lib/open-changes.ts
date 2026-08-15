import { useLayout } from '@/stores/layout';

/**
 * Show the working tree's changes.
 *
 * This used to raise a modal over the middle of the conversation — the same
 * mistake the file preview made: it covered the turn whose changes it was
 * describing, and on a clean tree it opened only to say there was nothing to
 * see. Reviewing now happens in the rail, beside the chat, in the panel that
 * already renders the diff and carries the commit action.
 */
export function openReviewChanges(): void {
  useLayout.getState().setRailTab('git');
  useLayout.getState().setRailOpen(true);
}
