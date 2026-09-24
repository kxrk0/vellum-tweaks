// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { latestPrReviewFindings } from './pr-fix';
import { buildPrReviewPrompt } from '@shared/pr-review-brief';
import type { Turn } from '../stores/chat';

const user = (id: string, text: string): Turn => ({ kind: 'user', turn: { id, text, ts: 0 } });
const agent = (id: string, text: string): Turn =>
  ({ kind: 'assistant', turn: { id, thinking: '', text, toolCallIds: [], body: [], streaming: false } }) as Turn;

describe('the review /fix-pr fixes', () => {
  it('is the answer to the request for that pull request, as the live chat shows it', () => {
    const turns = [user('u1', 'Review PR #7'), agent('a1', 'src/a.ts:3 — [major] leak — close it')];
    expect(latestPrReviewFindings(turns, 7)).toBe('src/a.ts:3 — [major] leak — close it');
  });

  it('is found the same way in a chat reloaded from disk, where the request is the full brief', () => {
    const turns = [user('u1', buildPrReviewPrompt(7)), agent('a1', 'findings')];
    expect(latestPrReviewFindings(turns, 7)).toBe('findings');
  });

  it('is the latest review of it, and stops at what the user said next', () => {
    const turns = [
      user('u1', 'Review PR #7'),
      agent('a1', 'old findings'),
      user('u2', 'Review PR #7'),
      agent('a2', 'new findings'),
      user('u3', 'yes, post it'),
      agent('a3', 'Posted.'),
    ];
    expect(latestPrReviewFindings(turns, 7)).toBe('new findings');
  });

  it('is nothing for a pull request this chat never reviewed', () => {
    const turns = [user('u1', 'Review PR #70'), agent('a1', 'findings for 70')];
    expect(latestPrReviewFindings(turns, 7)).toBeNull();
    expect(latestPrReviewFindings([user('u1', 'Review PR #7')], 7)).toBeNull();
  });
});
