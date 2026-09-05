import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';

/**
 * One row for one stretch of work.
 *
 * The header is a sentence made of counts — "Ran 2 commands (1 failed), read
 * 1 file, created 1 file +3" — and every step is behind the chevron in the
 * order it happened, reads as bare lines and writes and commands as their
 * own cards. A model that reasons between every call used to produce tools,
 * thinking, tools, thinking as a stripe of same-weight rows; a write used to
 * break the run and put a header above every stretch of reads.
 */

const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  over: Partial<ToolCallView> = {}
): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input, ...over }) as ToolCallView;

beforeEach(() => {
  cleanup();
  useChat.setState({
    toolCalls: {
      a: call('a', 'read_file', { path: 'src/app.ts' }),
      b: call('b', 'search_files', { pattern: 'jest' }),
      c: call('c', 'search_code', { query: 'where are uploads validated' }),
      w: call('w', 'write_to_file', { path: 'src/x.ts', content: 'one\ntwo\nthree' }),
      x: call('x', 'execute_command', { command: 'npm test' }),
      f: call('f', 'execute_command', { command: 'npm run lint' }, { status: 'error', isError: true, result: 'exit 1: lint failed\nmore' }),
      e: call('e', 'read_file', { path: 'missing.ts' }, { status: 'error', isError: true, result: 'ENOENT: no such file' }),
      l: call('l', 'list_files', { path: '.', recursive: true }),
    },
  });
});

const tool = (id: string) => ({ kind: 'tool' as const, id });

describe('the run header', () => {
  it('counts reads and searches into one sentence', () => {
    render(<ExploreGroup members={[tool('a'), tool('b'), tool('c')]} />);
    expect(screen.getByRole('button', { expanded: false }).textContent).toMatch(/^Read 1 file, searched 2 times/);
  });

  it('counts writes and commands in the same line, with the diff stat', () => {
    render(<ExploreGroup members={[tool('x'), tool('w'), tool('a')]} />);
    const header = screen.getByRole('button', { expanded: false });
    expect(header.textContent).toMatch(/Ran 1 command, read 1 file, created 1 file/);
    expect(header.textContent).toMatch(/\+3/);
  });

  it('names the failure inside the verb it happened to', () => {
    render(<ExploreGroup members={[tool('x'), tool('f'), tool('a')]} />);
    expect(screen.getByRole('button', { expanded: false }).textContent).toMatch(/Ran 2 commands \(1 failed\), read 1 file/);
  });

  it('counts only the tools, not the thinking', () => {
    render(
      <ExploreGroup
        members={[tool('a'), { kind: 'thinking', text: 'hm', startedAt: 1, endedAt: 2 }, tool('b')]}
      />
    );
    expect(screen.getByRole('button', { expanded: false }).textContent).toMatch(/^Read 1 file, searched once/);
  });

  it('a run of only reasoning says so', () => {
    render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'first', startedAt: 1, endedAt: 2 },
          { kind: 'thinking', text: 'second', startedAt: 3, endedAt: 4 },
        ]}
      />
    );
    expect(screen.getByRole('button', { expanded: false }).textContent).toMatch(/^Thought it through/);
  });

  it('ends the sentence with what the call in flight is doing, and opens the rows while it runs', () => {
    useChat.setState({
      toolCalls: {
        ...useChat.getState().toolCalls,
        live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }),
      },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    const header = screen.getByRole('button', { expanded: true });
    expect(header.textContent).toMatch(/^Read 1 file, creating index\.html/);
    // The live step is the last row of the open list, shimmering.
    const rows = [...container.querySelectorAll('.vlm-explore-rows .vlm-explore-row-label')];
    expect(rows[rows.length - 1]?.textContent).toMatch(/Creating index\.html/);
    expect(rows[rows.length - 1]?.className).toMatch(/shimmer/);
  });

  it('uses the reason the model gave for the change in flight', () => {
    useChat.setState({
      toolCalls: {
        ...useChat.getState().toolCalls,
        live: call('live', 'write_to_file', { path: 'index.html', content: '', reason: 'Creating the landing page' }, { status: 'running' }),
      },
    });
    render(<ExploreGroup members={[tool('live')]} />);
    expect(screen.getByRole('button', { expanded: true }).textContent).toMatch(/^Creating the landing page/);
  });

  it('renders nothing when its tools have not arrived yet', () => {
    const { container } = render(<ExploreGroup members={[tool('zz')]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('the steps behind the chevron', () => {
  it('keep every member in the order it happened', () => {
    const { container } = render(
      <ExploreGroup
        members={[tool('a'), { kind: 'thinking', text: 'need the config', startedAt: 1, endedAt: 4 }, tool('b')]}
      />
    );
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const rows = [...container.querySelectorAll('.vlm-explore-row-label')].map((n) => n.textContent ?? '');
    expect(rows[0]).toMatch(/app\.ts/);
    expect(rows[1]).toMatch(/Thinking/);
    expect(rows[2]).toMatch(/jest/);
  });

  it('a reasoning row opens its own text in place', () => {
    render(
      <ExploreGroup members={[tool('a'), { kind: 'thinking', text: 'the reasoning itself', startedAt: 1, endedAt: 4 }]} />
    );
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.queryByText('the reasoning itself')).toBeNull();
    fireEvent.click(screen.getByText(/Thinking/));
    expect(screen.getByText('the reasoning itself')).toBeTruthy();
  });

  it('a write is one line with its stat — no card, nothing opens in place', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w')]} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(container.querySelector('.vlm-tool-event')).toBeNull();
    const row = [...container.querySelectorAll('.vlm-explore-row')].find((r) => /x\.ts/.test(r.textContent ?? ''));
    expect(row?.querySelector('.vlm-explore-row-stat')?.textContent).toBe('+3');
  });

  it('a failed command shows its exit code and the first line of output on the row', () => {
    useChat.setState({
      toolCalls: {
        ...useChat.getState().toolCalls,
        t: call('t', 'execute_command', { command: 'npx tsc' }, { status: 'error', isError: true, result: 'Command exited with code 1.\n\nThis is not the tsc command you are looking for\n' }),
      },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('t')]} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(container.querySelector('.vlm-explore-row-exit')?.textContent).toBe('exit 1');
    expect(container.querySelector('.vlm-explore-row-excerpt')?.textContent).toMatch(/not the tsc command/);
  });

  it('does not chip a boolean argument', () => {
    const { container } = render(<ExploreGroup members={[tool('l'), tool('a')]} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(container.textContent).not.toMatch(/recursive/);
  });
});

describe('a failed read', () => {
  it('counts as a failure in the sentence and shows its reason as the row excerpt', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('e')]} />);
    expect(screen.getByRole('button', { expanded: false }).textContent).toMatch(/Read 2 files \(1 failed\)/);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(container.querySelector('.vlm-explore-row-excerpt')?.textContent).toMatch(/ENOENT/);
  });
});

describe('a settled reasoning row', () => {
  const open = (members: Parameters<typeof ExploreGroup>[0]['members']) => {
    const r = render(<ExploreGroup members={members} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    return r;
  };

  it('does not shimmer when it carries a zero end time', () => {
    const { container } = open([tool('a'), { kind: 'thinking', text: 'hm', startedAt: 0, endedAt: 0 }]);
    expect(container.querySelector('.vlm-explore-row--thought .vlm-thinking-shimmer')).toBeNull();
  });

  it('still shimmers while reasoning is genuinely open', () => {
    const { container } = open([tool('a'), { kind: 'thinking', text: 'hm', startedAt: 5 }]);
    expect(container.querySelector('.vlm-explore-row--thought .vlm-thinking-shimmer')).toBeTruthy();
  });

  it('reports the duration once the block has been closed', () => {
    open([tool('a'), { kind: 'thinking', text: 'hm', startedAt: 1000, endedAt: 4000 }]);
    expect(screen.getByText(/Thinking 3s/)).toBeTruthy();
  });
});
