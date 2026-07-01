import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { PinnedSummary } from './PinnedSummary';
import { usePlan } from '@/stores/plan';
import { useChat } from '@/stores/chat';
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
  usePlan.setState({ plan: null });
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
