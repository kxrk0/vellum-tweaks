import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ChatTasksDock } from './ChatTasksDock';
import { useBackground } from '@/stores/background';
import { useChatSessions } from '@/stores/chat-sessions';
import type { BackgroundTaskSummary } from '@shared/types';

/** A chat shows the tasks it sent off, until their work has landed. */

const task = (id: string, over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary => ({
  id,
  prompt: `brief ${id}`,
  mode: 'agent',
  status: 'completed',
  createdAt: Number(id.replace(/\D/g, '')) || 1,
  branch: `vellum/${id}`,
  originChatId: 'c1',
  ...over,
});

beforeEach(() => {
  cleanup();
  useChatSessions.setState({ activeChatId: 'c1' } as never);
});

describe('ChatTasksDock', () => {
  it('shows this chat’s tasks, where each is, and not another chat’s or a landed one', () => {
    useBackground.setState({
      tasks: [
        task('t1', { status: 'running', activity: { tool: 'execute_command', input: { reason: 'Running the tests' } } }),
        task('t2'),
        task('t3', { originChatId: 'c2' }),
        task('t4', { landed: 'merged' }),
      ],
    } as never);
    render(<ChatTasksDock />);
    expect(screen.getByText('brief t1')).toBeTruthy();
    expect(screen.getByText('Running the tests')).toBeTruthy();
    expect(screen.getByText('Ready to review')).toBeTruthy();
    expect(screen.queryByText('brief t3')).toBeNull();
    expect(screen.queryByText('brief t4')).toBeNull();
  });

  it('opens a finished task’s diff and a running one’s log', () => {
    const opened: string[] = [];
    const onDiff = (e: Event): void => void opened.push(`diff:${(e as CustomEvent).detail.taskId}`);
    const onLog = (e: Event): void => void opened.push(`log:${(e as CustomEvent).detail.taskId}`);
    window.addEventListener('vellum:open-task-diff', onDiff);
    window.addEventListener('vellum:open-task-log', onLog);
    try {
      useBackground.setState({ tasks: [task('t1', { status: 'running' }), task('t2')] } as never);
      render(<ChatTasksDock />);
      fireEvent.click(screen.getByText('brief t2'));
      fireEvent.click(screen.getByText('brief t1'));
      expect(opened).toEqual(['diff:t2', 'log:t1']);
    } finally {
      window.removeEventListener('vellum:open-task-diff', onDiff);
      window.removeEventListener('vellum:open-task-log', onLog);
    }
  });

  it('is nothing when this chat sent no task', () => {
    useBackground.setState({ tasks: [task('t3', { originChatId: 'c2' })] } as never);
    const { container } = render(<ChatTasksDock />);
    expect(container.innerHTML).toBe('');
  });
});
