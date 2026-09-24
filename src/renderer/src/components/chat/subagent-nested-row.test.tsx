import { describe, it, expect, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { SubagentsFor } from './SubagentRow';
import { useSubagents } from '@/stores/subagents';
import type { SubagentSummary } from '@shared/types';

/**
 * A child's own dispatch renders under the step that sent it — inside the
 * child's row — the same rule the top-level transcript follows for its own.
 * A grandchild has a parent call id, so it never falls to the foot of the
 * turn; if the child's row did not draw it, it would be drawn nowhere.
 */

const summary = (over: Partial<SubagentSummary>): SubagentSummary =>
  ({
    id: 'x',
    agentType: 'explore',
    prompt: 'p',
    mode: 'ask',
    model: 'm',
    status: 'completed',
    startedAt: 0,
    endedAt: 1000,
    ...over,
  }) as SubagentSummary;

beforeEach(() => {
  cleanup();
  useSubagents.setState({
    subagents: [
      summary({ id: 'child', agentType: 'general-purpose', prompt: 'Implement the loader.', parentToolId: 'top-call' }),
      summary({ id: 'scout', agentType: 'explore', prompt: 'Find where config is read.', parentToolId: 'child-call' }),
    ],
    transcripts: {
      child: {
        turns: [
          {
            kind: 'assistant',
            turn: {
              id: 'a',
              thinking: '',
              text: '',
              toolCallIds: ['child-call'],
              body: [{ kind: 'tools', ids: ['child-call'] }],
              streaming: false,
            },
          },
        ],
        toolCalls: {
          'child-call': {
            id: 'child-call',
            name: 'new_task',
            partialJson: '',
            finalInput: { subagent_type: 'explore', prompt: 'Find where config is read.' },
            status: 'success',
          },
        },
      },
    },
  } as never);
});

describe('a subagent that dispatched one of its own', () => {
  it('shows its scout under the step that sent it', () => {
    const { container } = render(<SubagentsFor toolId="top-call" />);
    fireEvent.click(screen.getByRole('button', { name: /Implement the loader/ }));
    const child = container.querySelector('[data-subagent-id="child"]')!;
    // Inside the child's row, not beside it.
    expect(child.querySelector('[data-subagent-id="scout"]')).not.toBeNull();
    expect(container.querySelectorAll('.vlm-sub')).toHaveLength(2);
  });
});
