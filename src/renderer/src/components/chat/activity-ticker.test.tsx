import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { ActivityTicker } from './ActivityTicker';
import { useChat, type ToolCallView, type AssistantTurn } from '@/stores/chat';

/**
 * The one live line of a streaming turn.
 *
 * Three defects this replaces, each pinned here: the live label lived in the
 * LAST activity group's header, so a write split the run and the line walked
 * down the page; a label identical to the previous one did not animate,
 * because the slot was keyed on its text; and the outgoing word vanished
 * instead of leaving.
 */

const call = (id: string, name: string, status: ToolCallView['status'], input: Record<string, unknown> = {}): ToolCallView =>
  ({ id, name, partialJson: '', status, finalInput: input }) as ToolCallView;

const turn = (over: Partial<AssistantTurn> = {}): AssistantTurn => ({
  id: 'a1', text: '', thinking: '', toolCallIds: [], body: [], streaming: true, ...over,
});

beforeEach(() => {
  cleanup();
  vi.useRealTimers();
  useChat.setState({ toolCalls: {} });
});

describe('ActivityTicker', () => {
  it('names the call in flight, whatever kind it is', () => {
    useChat.setState({
      toolCalls: {
        r: call('r', 'read_file', 'success', { path: 'src/a.ts' }),
        w: call('w', 'write_to_file', 'running', { path: 'src/b.ts' }),
      },
    });
    render(<ActivityTicker turn={turn({ toolCallIds: ['r', 'w'] })} toolIds={['r', 'w']} />);
    // A write is a step like any other here — it used to break the run.
    expect(screen.getByText(/b\.ts/)).toBeTruthy();
  });

  it('counts every step, reads and writes alike', () => {
    useChat.setState({
      toolCalls: {
        a: call('a', 'read_file', 'success', { path: 'x' }),
        b: call('b', 'execute_command', 'success', { command: 'npm test' }),
        c: call('c', 'write_to_file', 'success', { path: 'y' }),
      },
    });
    render(<ActivityTicker turn={turn({ toolCallIds: ['a', 'b', 'c'] })} toolIds={['a', 'b', 'c']} />);
    // The count is not printed — it lives in the accessible name only.
    expect(screen.queryByText(/3 steps/)).toBeNull();
    expect(screen.getByRole('button').getAttribute('aria-label')).toMatch(/3/);
  });

  it('moves the slot even when the next label is identical', () => {
    vi.useFakeTimers();
    useChat.setState({
      toolCalls: { a: call('a', 'read_file', 'running', { path: 'package.json' }) },
    });
    const { container, rerender } = render(
      <ActivityTicker turn={turn({ toolCallIds: ['a'] })} toolIds={['a']} />
    );
    const first = container.querySelector('.vlm-ticker-word--in');
    expect(first).toBeTruthy();

    // Same label, next step: a second read of the same file. Store and props
    // move together, as they do in the app — one step, one transition.
    act(() => {
      useChat.setState({
        toolCalls: {
          a: call('a', 'read_file', 'success', { path: 'package.json' }),
          b: call('b', 'read_file', 'running', { path: 'package.json' }),
        },
      });
      rerender(<ActivityTicker turn={turn({ toolCallIds: ['a', 'b'] })} toolIds={['a', 'b']} />);
    });
    // Label text is unchanged, so keyed-on-text would not remount. The slot is
    // keyed on the step: the first read leaves, the second arrives, one live
    // word — and the count reflects the new step.
    expect(screen.getByRole('button').getAttribute('aria-label')).toMatch(/2/);
    expect(container.querySelector('.vlm-ticker-word--out')?.textContent).toMatch(/package\.json/);
    expect(container.querySelectorAll('.vlm-ticker-word--in')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('says it is thinking when the open thinking block is hidden behind it', () => {
    useChat.setState({ toolCalls: { a: call('a', 'read_file', 'success', { path: 'a.ts' }) } });
    render(
      <ActivityTicker
        turn={turn({
          toolCallIds: ['a'],
          body: [{ kind: 'tools', ids: ['a'] }, { kind: 'thinking', text: 'hm', startedAt: 1 }],
        })}
        toolIds={['a']}
      />
    );
    // The block's own shimmer lives inside the collapsed body; the slot says it.
    expect(screen.getByText(/Thinking/)).toBeTruthy();
  });

  it('goes quiet while the answer streams: no spinner, no word, the count stays', () => {
    useChat.setState({ toolCalls: { a: call('a', 'read_file', 'success', { path: 'a.ts' }) } });
    const { container } = render(
      <ActivityTicker
        turn={turn({
          toolCallIds: ['a'],
          body: [{ kind: 'tools', ids: ['a'] }, { kind: 'text', text: 'Here is the answer' }],
        })}
        toolIds={['a']}
      />
    );
    expect(container.querySelector('.vlm-tool-event-icon')).toBeNull();
    expect(container.querySelector('.vlm-ticker-word--in')).toBeNull();
    expect(screen.getByRole('button').getAttribute('aria-label')).toMatch(/1/);
    // It used to fall through to "Getting started" above a reply already arriving.
    expect(screen.queryByText(/Getting started/)).toBeNull();
  });

  it('renders nothing for a reply with no steps behind it', () => {
    const { container } = render(
      <ActivityTicker
        turn={turn({ body: [{ kind: 'text', text: 'Just an answer' }] })}
        toolIds={[]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('lets the previous word leave when the label changes', () => {
    vi.useFakeTimers();
    useChat.setState({ toolCalls: { a: call('a', 'read_file', 'running', { path: 'a.ts' }) } });
    const { container, rerender } = render(
      <ActivityTicker turn={turn({ toolCallIds: ['a'] })} toolIds={['a']} />
    );
    // Store and props move together, as they do in the app: one step, one
    // transition. Updating them separately would pass through the gap phase
    // and the leaving word would be that, not the read.
    act(() => {
      useChat.setState({
        toolCalls: {
          a: call('a', 'read_file', 'success', { path: 'a.ts' }),
          b: call('b', 'search_files', 'running', { pattern: 'foo' }),
        },
      });
      rerender(<ActivityTicker turn={turn({ toolCallIds: ['a', 'b'] })} toolIds={['a', 'b']} />);
    });
    // Right after the change both words are present: one leaving, one arriving.
    expect(container.querySelector('.vlm-ticker-word--out')?.textContent).toMatch(/a\.ts/);
    expect(container.querySelector('.vlm-ticker-word--in')?.textContent).toMatch(/foo/);
    // And the leaving word is gone once its exit has played.
    act(() => { vi.advanceTimersByTime(300); });
    expect(container.querySelector('.vlm-ticker-word--out')).toBeNull();
    vi.useRealTimers();
  });

  it('keeps the last step on screen, in the past tense, while waiting for the model', () => {
    useChat.setState({ toolCalls: { a: call('a', 'read_file', 'success', { path: 'a.ts' }) } });
    const { container } = render(
      <ActivityTicker
        turn={turn({ toolCallIds: ['a'], body: [{ kind: 'tools', ids: ['a'] }] })}
        toolIds={['a']}
      />
    );
    // Nothing in flight: no invented phrase. The step that just happened
    // stays, said as done, and the spinner keeps turning.
    expect(screen.getByText(/Read a\.ts/)).toBeTruthy();
    expect(container.querySelector('.vlm-ticker-word--in .vlm-tool-event-icon')).toBeTruthy();
    expect(screen.queryByText(/Deciding|Getting started/)).toBeNull();
  });

  it('renders nothing for a turn that only thinks', () => {
    const { container } = render(
      <ActivityTicker
        turn={turn({ body: [{ kind: 'thinking', text: 'hm', startedAt: 1 }] })}
        toolIds={[]}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('exposes the steps behind the chevron only when given them', () => {
    useChat.setState({ toolCalls: { a: call('a', 'read_file', 'success', { path: 'a.ts' }) } });
    const { container } = render(
      <ActivityTicker turn={turn({ toolCallIds: ['a'] })} toolIds={['a']}>
        <div data-testid="rows">rows</div>
      </ActivityTicker>
    );
    expect(container.querySelector('.vlm-tool-event-chev')).toBeTruthy();
    expect(screen.getByRole('button', { expanded: false })).toBeTruthy();
  });
});
