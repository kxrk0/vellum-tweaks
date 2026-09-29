// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { useAttention } from './attention';
import { useChatSessions } from './chat-sessions';

beforeEach(() => {
  useAttention.setState({ outcomes: {}, pendingQuestions: {} });
  useChatSessions.setState({ activeChatId: null });
});

describe('useAttention', () => {
  it('a turn that asked a question ends as asked; one that did not, as finished', () => {
    const a = useAttention.getState();
    a.noteTurnStarted('c1');
    a.noteQuestion('c1', 'Which API?');
    a.noteTurnEnded('c1');
    a.noteTurnStarted('c2');
    a.noteTurnEnded('c2');
    const { outcomes } = useAttention.getState();
    expect(outcomes['c1']).toMatchObject({ kind: 'asked', question: 'Which API?' });
    expect(outcomes['c2']).toMatchObject({ kind: 'finished' });
  });

  it('forgets a chat when it starts again, and when it is opened', () => {
    const a = useAttention.getState();
    a.noteFailed('c1', 'rate limited');
    a.noteTurnEnded('c2');
    a.noteTurnStarted('c1');
    expect(useAttention.getState().outcomes['c1']).toBeUndefined();
    useChatSessions.getState().setActiveChatId('c2');
    expect(useAttention.getState().outcomes).toEqual({});
  });
});
