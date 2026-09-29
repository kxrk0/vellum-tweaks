import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { RemoteTranscriptOverlay } from './RemoteTranscriptOverlay';
import { useRemoteFleet } from '@/stores/remote-fleet';
import type { HistoryTurn } from '@shared/types';

/**
 * A runner's transcript reads like the chat: the brief as the title (not
 * repeated), the model's prose, and each tool call one sentence whose output
 * stays closed until asked for.
 */
const HISTORY: HistoryTurn[] = [
  { kind: 'user', text: 'Fix the login bug' },
  {
    kind: 'assistant',
    text: 'Running the tests first.',
    toolCalls: [
      { id: 'c1', name: 'execute_command', input: { command: 'npm test' }, result: '3 failed', isError: true },
    ],
    body: [
      { kind: 'text', text: 'Running the tests first.' },
      { kind: 'tools', ids: ['c1'] },
    ],
  },
];

let history: HistoryTurn[] = HISTORY;
beforeEach(() => {
  history = HISTORY;
  useRemoteFleet.setState({
    fleets: [
      {
        runner: 'box',
        root: '/srv/app',
        failure: null,
        tasks: [{ id: 't1', prompt: 'Fix the login bug', mode: 'agent', status: 'completed', createdAt: 1, chatId: 'ch1' }],
      },
    ],
  });
  (window as unknown as { api: unknown }).api = { remote: { taskTranscript: async () => history } };
});
afterEach(cleanup);

describe('RemoteTranscriptOverlay', () => {
  it('shows the prose and each tool call as a sentence, its output closed until opened', async () => {
    render(<RemoteTranscriptOverlay runner="box" taskId="t1" chatId="ch1" onClose={() => {}} />);
    expect(await screen.findByText('Running the tests first.')).toBeTruthy();
    // The brief is the title only.
    expect(screen.getAllByText('Fix the login bug')).toHaveLength(1);
    expect(screen.queryByText('3 failed')).toBeNull();
    const row = screen.getByRole('button', { expanded: false });
    fireEvent.click(row);
    expect(screen.getByText('3 failed')).toBeTruthy();
  });

  it('says so when the runner has written nothing yet', async () => {
    history = [{ kind: 'user', text: 'Fix the login bug' }];
    render(<RemoteTranscriptOverlay runner="box" taskId="t1" chatId="ch1" onClose={() => {}} />);
    expect(await screen.findByText('Nothing written yet')).toBeTruthy();
  });
});
