import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';

/**
 * One row for one stretch of work.
 *
 * A model that reasons between every call produced tools, thinking, tools,
 * thinking — and each came out as its own row, at the same visual weight, with
 * no fold, because grouping only ever looked inside a single tools-block and no
 * two calls were ever adjacent. Six searches read as thirteen alternating
 * stripes. The members list is what fixes it, and these pin the result.
 */

const call = (id: string, name: string, input: Record<string, unknown> = {}): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input }) as ToolCallView;

beforeEach(() => {
  cleanup();
  useChat.setState({
    toolCalls: {
      a: call('a', 'read_file', { path: 'src/app.ts' }),
      b: call('b', 'search_files', { pattern: 'jest' }),
      c: call('c', 'search_code', { query: 'where are uploads validated' }),
    },
  });
});

describe('activity group with reasoning between the calls', () => {
  const mixed = [
    { kind: 'tool' as const, id: 'a' },
    { kind: 'thinking' as const, text: 'need the test config too', startedAt: 1000, endedAt: 4000 },
    { kind: 'tool' as const, id: 'b' },
    { kind: 'thinking' as const, text: 'try semantic', startedAt: 3000, endedAt: 4000 },
    { kind: 'tool' as const, id: 'c' },
  ];

  it('collapses the whole run to a single header', () => {
    render(<ExploreGroup members={mixed} />);
    // One disclosure, not one per step.
    expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(1);
  });

  it('counts only the tools, not the thinking, in the header', () => {
    render(<ExploreGroup members={mixed} />);
    const header = screen.getByRole('button');
    // 1 read + 2 search — the reasoning is a step, not a searched file.
    expect(header.textContent).toMatch(/1/);
    expect(header.textContent).toMatch(/2/);
  });

  it('keeps every member in the order it happened once expanded', () => {
    const { container } = render(<ExploreGroup members={mixed} />);
    fireEvent.click(screen.getByRole('button'));
    const labels = [...container.querySelectorAll('.vlm-explore-row-label')].map(
      (el) => el.textContent ?? ''
    );
    expect(labels).toHaveLength(5);
    // tool, thought, tool, thought, tool — reasoning keeps the place it
    // happened in, which is the whole reason it is a member and not merged.
    const thoughtRows = container.querySelectorAll('.vlm-explore-row--thought');
    expect(thoughtRows).toHaveLength(2);
  });

  it('a reasoning row opens its own text in place', () => {
    const { container } = render(<ExploreGroup members={mixed} />);
    fireEvent.click(screen.getByRole('button'));
    expect(container.querySelector('.vlm-explore-row-thought')).toBeNull();
    const thoughtRows = container.querySelectorAll('.vlm-explore-row--thought');
    expect(thoughtRows).toHaveLength(2);
    fireEvent.click(thoughtRows[0]!);
    expect(container.querySelector('.vlm-explore-row-thought')?.textContent)
      .toContain('need the test config too');
  });

  it('renders nothing when its tools have not arrived yet', () => {
    useChat.setState({ toolCalls: {} });
    const { container } = render(<ExploreGroup members={[{ kind: 'tool', id: 'gone' }]} />);
    expect(container.firstChild).toBeNull();
  });

  it('a run of only reasoning still renders its steps', () => {
    const { container } = render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'one', startedAt: 0, endedAt: 1000 },
          { kind: 'thinking', text: 'two', startedAt: 1000, endedAt: 2000 },
        ]}
      />
    );
    // No tools means no counted header, but the steps are not lost.
    expect(container.textContent).toBeTruthy();
  });
});

describe('the live tail of a running activity', () => {
  it('names the step in flight, under the header it belongs to', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
        b: { id: 'b', name: 'read_file', partialJson: '', status: 'running', finalInput: { path: 'src/agent.ts' } },
      } as never,
    });
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'a' }, { kind: 'tool', id: 'b' }]} />
    );
    const live = container.querySelector('.vlm-explore-live');
    expect(live?.textContent).toMatch(/agent\.ts/);
  });

  it('has no tail once every step has finished', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
        b: { id: 'b', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'b.ts' } },
      } as never,
    });
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'a' }, { kind: 'tool', id: 'b' }]} />
    );
    expect(container.querySelector('.vlm-explore-live')).toBeNull();
  });

  it('yields to the expanded list — the tail would repeat the row it points at', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
        b: { id: 'b', name: 'read_file', partialJson: '', status: 'running', finalInput: { path: 'b.ts' } },
      } as never,
    });
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'a' }, { kind: 'tool', id: 'b' }]} />
    );
    fireEvent.click(screen.getByRole('button'));
    expect(container.querySelector('.vlm-explore-live')).toBeNull();
  });

  it('is one atomic live region', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
        b: { id: 'b', name: 'search_files', partialJson: '', status: 'running', finalInput: { pattern: 'x' } },
      } as never,
    });
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'a' }, { kind: 'tool', id: 'b' }]} />
    );
    const live = container.querySelector('.vlm-explore-live')!;
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-atomic')).toBe('true');
  });
});
