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

describe('the header is the one live slot', () => {
  const running = () => ({
    a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
    b: { id: 'b', name: 'read_file', partialJson: '', status: 'running', finalInput: { path: 'src/agent.ts' } },
  });
  const settled = () => ({
    a: { id: 'a', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'a.ts' } },
    b: { id: 'b', name: 'read_file', partialJson: '', status: 'done', finalInput: { path: 'b.ts' } },
  });
  const pair = [{ kind: 'tool' as const, id: 'a' }, { kind: 'tool' as const, id: 'b' }];

  it('the header itself says what is in flight — not a second line under it', () => {
    // The status used to sit on its own row beneath the header, so two things
    // moved and the live line walked further down the page with every step.
    useChat.setState({ toolCalls: running() as never });
    const { container } = render(<ExploreGroup members={pair} phaseLabel={null} />);
    const header = container.querySelector('.vlm-tool-event-header')!;
    expect(header.textContent).toMatch(/agent\.ts/);
    // Nothing renders below the header while it is running.
    expect(container.querySelectorAll('.vlm-explore-live')).toHaveLength(0);
  });

  it('the live label replaces the counts, so the slot holds one thing at a time', () => {
    useChat.setState({ toolCalls: running() as never });
    const { container } = render(<ExploreGroup members={pair} phaseLabel={null} />);
    expect(container.querySelector('.vlm-explore-counts')).toBeNull();
  });

  it('settles to the counted summary the moment nothing is in flight', () => {
    useChat.setState({ toolCalls: settled() as never });
    const { container } = render(<ExploreGroup members={pair} />);
    expect(container.querySelector('.vlm-explore-counts')).toBeTruthy();
    expect(container.querySelector('.vlm-status-word')).toBeNull();
  });

  it('shows the turn phase in the same slot when no tool is running', () => {
    // The gap between steps is a state like any other and belongs in the slot
    // the states flow through, not on a line of its own.
    useChat.setState({ toolCalls: settled() as never });
    const { container } = render(
      <ExploreGroup members={pair} phaseLabel="Deciding the next step" />
    );
    const header = container.querySelector('.vlm-tool-event-header')!;
    expect(header.textContent).toMatch(/Deciding the next step/);
  });

  it('a running tool outranks the phase — the concrete step wins the slot', () => {
    useChat.setState({ toolCalls: running() as never });
    const { container } = render(
      <ExploreGroup members={pair} phaseLabel="Deciding the next step" />
    );
    const header = container.querySelector('.vlm-tool-event-header')!;
    expect(header.textContent).toMatch(/agent\.ts/);
    expect(header.textContent).not.toMatch(/Deciding/);
  });

  // Since the ActivityTicker took over the live line, a group is the slot only
  // when it is handed the phase. One rendered inside the ticker's expanded
  // steps keeps its counted header — or opening the steps would put a second
  // moving line on screen.
  it('does not animate a label unless it is the designated slot', () => {
    useChat.setState({ toolCalls: running() as never });
    const { container } = render(<ExploreGroup members={pair} />);
    expect(container.querySelector('.vlm-tool-event-label.vlm-status-word')).toBeNull();
    expect(container.querySelector('.vlm-explore-counts')).toBeTruthy();
  });

  it('keys the slot on its text so each state animates in place', () => {
    useChat.setState({ toolCalls: running() as never });
    const { container } = render(<ExploreGroup members={pair} phaseLabel={null} />);
    // vlm-status-word carries the rise-and-fade; without the class the change
    // would be an instant text swap.
    expect(container.querySelector('.vlm-tool-event-label.vlm-status-word')).toBeTruthy();
  });
});
/**
 * A failed row shows one icon and nothing else.
 *
 * It used to print the raw failure under the row — two lines of
 * "Failed to read C:\\…\\dna.json: ENOENT: no such file or directory, open
 * '…'" — which made the loudest element inside the fold a message the model
 * had already read and recovered from. The reason stays reachable on hover.
 */
describe('a failed row', () => {
  const failing = (id: string, name: string, input: Record<string, unknown>, result: string) =>
    ({
      id, name, partialJson: '', status: 'error', isError: true,
      finalInput: input, result,
    }) as ToolCallView;

  const ENOENT =
    "Failed to read C:\\Users\\oguz\\Desktop\\aga\\.vellum\\dna.json: ENOENT: no such file or directory";

  beforeEach(() => {
    useChat.setState({
      toolCalls: {
        f: failing('f', 'read_file', { path: '.vellum/dna.json' }, ENOENT),
        g: failing('g', 'execute_command', { command: 'ls -la C:/Users/oguz/Desktop/aga' }, 'Command exited with code 2.'),
        ok: call('ok', 'read_file', { path: 'src/app.ts' }),
      },
    });
  });

  const members = [
    { kind: 'tool' as const, id: 'f' },
    { kind: 'tool' as const, id: 'g' },
    { kind: 'tool' as const, id: 'ok' },
  ];

  it('does not print the failure text anywhere', () => {
    render(<ExploreGroup members={members} />);
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    expect(screen.queryByText(/ENOENT/)).toBeNull();
    expect(screen.queryByText(/no such file or directory/)).toBeNull();
    expect(screen.queryByText(/Command exited with code/)).toBeNull();
  });

  it('marks each failed row with the fail icon', () => {
    const { container } = render(<ExploreGroup members={members} />);
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    // Two failures among three rows.
    expect(container.querySelectorAll('.vlm-explore-row-fail')).toHaveLength(2);
  });

  it('keeps the reason on hover so nothing is actually lost', () => {
    const { container } = render(<ExploreGroup members={members} />);
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    const titles = [...container.querySelectorAll('.vlm-explore-row')].map((el) =>
      el.getAttribute('title')
    );
    expect(titles.some((t) => t?.includes('ENOENT'))).toBe(true);
  });

  // The label already reads "Ran ls -la …"; a chip repeating it put the same
  // string on the row twice.
  // The only boolean argument in the whole registry is list_files.recursive,
  // and its schema says "Default true" — the chip restated the default beside
  // a label that had already said what happened.
  it('does not chip a boolean argument', () => {
    useChat.setState({
      toolCalls: {
        r: call('r', 'list_files', { path: '.', recursive: true }),
        w: call('w', 'read_file', { path: 'src/app.ts', start_line: 420 }),
      },
    });
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'r' }, { kind: 'tool', id: 'w' }]} />
    );
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    const chips = [...container.querySelectorAll('.vlm-explore-row-arg')].map((el) => el.textContent);
    expect(chips).not.toContain('recursive=true');
    // A number still names a real distinction and stays.
    expect(chips).toContain('start_line=420');
  });

  it('does not repeat the command as an argument chip', () => {
    const { container } = render(<ExploreGroup members={members} />);
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    const chips = [...container.querySelectorAll('.vlm-explore-row-arg')].map((el) => el.textContent);
    expect(chips.some((c) => c?.startsWith('command='))).toBe(false);
  });
});
/**
 * A reloaded transcript is finished, and must not look busy.
 *
 * Replay rebuilt reasoning blocks with `startedAt: 0` and no `endedAt`, and the
 * row read a missing end as "still running" — so every archived chat came back
 * with its Thinking rows shimmering. `endedAt: 0` now marks settled-with-no-
 * known-duration, and only an ABSENT end means live.
 */
describe('a settled reasoning row', () => {
  it('does not shimmer when it carries a zero end time', () => {
    const { container } = render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'replayed thought', startedAt: 0, endedAt: 0 },
          { kind: 'tool', id: 'a' },
        ]}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    expect(container.querySelectorAll('.vlm-thinking-shimmer')).toHaveLength(0);
  });

  it('still shimmers while reasoning is genuinely open', () => {
    const { container } = render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'live thought', startedAt: 1000 },
          { kind: 'tool', id: 'a' },
        ]}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    expect(container.querySelectorAll('.vlm-thinking-shimmer').length).toBeGreaterThan(0);
  });

  it('reports the duration once the block has been closed', () => {
    render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'took a while', startedAt: 1000, endedAt: 4000 },
          { kind: 'tool', id: 'a' },
        ]}
      />
    );
    fireEvent.click(screen.getAllByRole('button', { expanded: false })[0]!);
    expect(screen.getByText(/3s/)).toBeTruthy();
  });
});
