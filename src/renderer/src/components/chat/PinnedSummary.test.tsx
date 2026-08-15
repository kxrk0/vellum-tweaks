import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { PinnedSummary } from './PinnedSummary';
import { usePlan } from '@/stores/plan';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import type { ToolCallView } from '@/stores/chat';
import type { AgentPlan } from '@shared/types';

const PLAN: AgentPlan = {
  title: 'Test plan',
  summary: 'Verify before ship.',
  steps: [
    { title: 'Read', status: 'completed' },
    { title: 'Wire', status: 'in_progress' },
    { title: 'Test', status: 'pending' },
  ],
  explanation: 'wiring next',
  updatedAt: 1,
};

const USER_TURN = { kind: 'user' as const, turn: { id: 'u', text: 'hi', ts: 1 } };

function tc(name: string, finalInput: Record<string, unknown>): ToolCallView {
  return { id: name, name, partialJson: '', status: 'success', finalInput };
}

beforeEach(() => {
  usePlan.setState({ plan: null, chatId: null });
  useChat.setState({ turns: [], toolCalls: {} });
});
afterEach(() => {
  cleanup();
});

describe('PinnedSummary', () => {
  it('is hidden until a conversation exists', () => {
    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-row')).toBeNull();
  });

  it('shows the toggle once there is a conversation; panel closed initially', () => {
    useChat.setState({ turns: [USER_TURN], toolCalls: {} });
    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-trigger')).not.toBeNull();
    expect(container.querySelector('.vlm-psum-panel')).toBeNull();
  });

  it('shows plan progress + the live dot on the toggle when a plan is active', () => {
    useChat.setState({ turns: [USER_TURN], toolCalls: {} });
    usePlan.setState({ plan: PLAN });
    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-count')?.textContent).toBe('1/3');
    expect(container.querySelector('.vlm-planpin-live')).not.toBeNull();
  });

  it('opens a panel with the Plan (title + summary + steps) and Sources sections', () => {
    useChat.setState({
      turns: [USER_TURN],
      toolCalls: { t1: tc('read_file', { path: 'src/a.ts' }), t2: tc('write_to_file', { path: 'src/b.ts' }) },
    });
    usePlan.setState({ plan: PLAN });
    const { container, getByText } = render(<PinnedSummary />);
    fireEvent.click(container.querySelector('.vlm-psum-trigger') as HTMLElement);
    expect(container.querySelector('.vlm-psum-panel')).not.toBeNull();
    expect(getByText('Test plan')).toBeInTheDocument();
    expect(getByText('Verify before ship.')).toBeInTheDocument();
    expect(getByText('Wire')).toBeInTheDocument();
    expect(getByText('src/a.ts')).toBeInTheDocument();
    expect(getByText('src/b.ts')).toBeInTheDocument();
    expect(container.querySelectorAll('.vlm-psum-src')).toHaveLength(2);
    expect(container.querySelector('.vlm-psum-src-dot.is-edited')).not.toBeNull(); // b.ts was written
  });

  it('shows empty states — No plan yet / No sources yet', () => {
    useChat.setState({ turns: [USER_TURN], toolCalls: {} });
    const { container, getByText } = render(<PinnedSummary />);
    fireEvent.click(container.querySelector('.vlm-psum-trigger') as HTMLElement);
    expect(getByText('No plan yet')).toBeInTheDocument();
    expect(getByText('No sources yet')).toBeInTheDocument();
  });
});

describe('PinnedSummary — plan belongs to a chat', () => {
  it('hides a plan broadcast by a different chat', () => {
    // A background session writing its own plan must not describe work the
    // user is not looking at.
    useChatSessions.setState({ activeChatId: 'chat-A' } as never);
    usePlan.setState({ plan: PLAN, chatId: 'chat-B' });
    useChat.setState({ turns: [USER_TURN] });

    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-count')).toBeNull();
  });

  it('shows a plan broadcast by the active chat', () => {
    useChatSessions.setState({ activeChatId: 'chat-A' } as never);
    usePlan.setState({ plan: PLAN, chatId: 'chat-A' });
    useChat.setState({ turns: [USER_TURN] });

    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-count')?.textContent).toContain('1');
  });

  it('shows a plan that arrived without a chat id', () => {
    // CLI and api-server paths broadcast without one; the plan is still the
    // only plan there is.
    useChatSessions.setState({ activeChatId: 'chat-A' } as never);
    usePlan.setState({ plan: PLAN, chatId: null });
    useChat.setState({ turns: [USER_TURN] });

    const { container } = render(<PinnedSummary />);
    expect(container.querySelector('.vlm-psum-count')).not.toBeNull();
  });
});

describe('usePlan.loadFor', () => {
  it('keeps the newest chat when a slower read lands late', async () => {
    // Switch A → B while A's read is still in flight: B must win.
    const resolvers: Record<string, (p: AgentPlan | null) => void> = {};
    (window as unknown as { api: unknown }).api = {
      plan: {
        get: (id: string) =>
          new Promise<AgentPlan | null>((resolve) => {
            resolvers[id] = resolve;
          }),
      },
    };

    const slow = usePlan.getState().loadFor('chat-A');
    const fast = usePlan.getState().loadFor('chat-B');
    resolvers['chat-B']!({ ...PLAN, title: 'B plan' });
    await fast;
    resolvers['chat-A']!({ ...PLAN, title: 'A plan' });
    await slow;

    expect(usePlan.getState().chatId).toBe('chat-B');
    expect(usePlan.getState().plan?.title).toBe('B plan');
  });

  it('clears when there is no chat', async () => {
    usePlan.setState({ plan: PLAN, chatId: 'chat-A' });
    await usePlan.getState().loadFor(null);
    expect(usePlan.getState().plan).toBeNull();
  });
});
