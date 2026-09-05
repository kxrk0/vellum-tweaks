import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';

/**
 * One stretch of work is ONE line (v4, 2026-09-05). The line is a sentence of
 * counts; nothing opens in place — the line opens the stretch in the rail's
 * Inspect tab. Only the files it created, the files it edited and a failed
 * command surface under it, one row each.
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
  useInspect.getState().clear();
  useChat.setState({
    toolCalls: {
      a: call('a', 'read_file', { path: 'src/app.ts' }),
      b: call('b', 'search_files', { pattern: 'jest' }),
      c: call('c', 'search_code', { query: 'where are uploads validated' }),
      w: call('w', 'write_to_file', { path: 'src/x.ts', content: 'one\ntwo\nthree' }),
      w2: call('w2', 'write_to_file', { path: 'src/y.ts', content: 'a' }),
      r: call('r', 'replace_in_file', { path: 'src/z.ts', diff: '<<<<<<< SEARCH\nold\n=======\nnew\nnewer\n>>>>>>> REPLACE' }),
      x: call('x', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
      f: call('f', 'execute_command', { command: 'npx tsc' }, { status: 'error', isError: true, result: 'Command exited with code 1.\n\nThis is not the tsc command you are looking for\n' }),
      e: call('e', 'read_file', { path: 'missing.ts' }, { status: 'error', isError: true, result: 'ENOENT: no such file' }),
      p: call('p', 'update_plan', { steps: [{ title: 'Add clamp', status: 'completed' }, { title: 'Add the test', status: 'in_progress' }] }, { result: 'Plan 1/2' }),
    },
  });
});

const tool = (id: string) => ({ kind: 'tool' as const, id });
const line = () => screen.getByRole('button', { name: /context steps/ });

describe('the line', () => {
  it('is a sentence of counts', () => {
    render(<ExploreGroup members={[tool('a'), tool('b'), tool('c')]} />);
    expect(line().textContent).toMatch(/^Read 1 file, searched 2 times/);
  });

  it('names a failure inside the verb it happened to', () => {
    render(<ExploreGroup members={[tool('x'), tool('f'), tool('a')]} />);
    expect(line().textContent).toMatch(/Ran 2 commands \(1 failed\), read 1 file/);
  });

  it('counts only the tools, not the thinking', () => {
    render(<ExploreGroup members={[tool('a'), { kind: 'thinking', text: 'hm', startedAt: 1, endedAt: 2 }, tool('b')]} />);
    expect(line().textContent).toMatch(/^Read 1 file, searched once/);
  });

  it('ends with what the call in flight is doing, and shimmers', () => {
    useChat.setState({
      toolCalls: { ...useChat.getState().toolCalls, live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }) },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    expect(line().textContent).toMatch(/^Read 1 file — creating index\.html/);
    expect(container.querySelector('.vlm-run-text')?.className).toMatch(/shimmer/);
  });

  it('a lone call in flight is the whole sentence, with the reason the model gave', () => {
    useChat.setState({
      toolCalls: { ...useChat.getState().toolCalls, live: call('live', 'write_to_file', { path: 'index.html', content: '', reason: 'Creating the landing page' }, { status: 'running' }) },
    });
    render(<ExploreGroup members={[tool('live')]} />);
    expect(line().textContent).toMatch(/^Creating the landing page/);
  });

  it('opens the stretch in Inspect instead of expanding', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('b')]} />);
    fireEvent.click(line());
    expect(useInspect.getState().members).toEqual([tool('a'), tool('b')]);
    expect(container.querySelector('.vlm-explore-row')).toBeNull();
    expect(container.querySelector('.vlm-tool-event')).toBeNull();
  });

  it('renders nothing when its tools have not arrived yet', () => {
    const { container } = render(<ExploreGroup members={[tool('zz')]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('what surfaces under the line', () => {
  it('the files it created, with the stat, each name a link', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w'), tool('w2')]} />);
    const mark = container.querySelector('.vlm-run-mark');
    expect(mark?.textContent).toMatch(/Created x\.ts, y\.ts/);
    expect(mark?.querySelector('.vlm-run-stat')?.textContent).toBe('+4');
    expect(mark?.querySelectorAll('.vlm-run-file')).toHaveLength(2);
  });

  it('the files it edited, as their own row', () => {
    const { container } = render(<ExploreGroup members={[tool('w'), tool('r')]} />);
    const marks = [...container.querySelectorAll('.vlm-run-mark')].map((m) => m.textContent ?? '');
    expect(marks[0]).toMatch(/^Created x\.ts/);
    expect(marks[1]).toMatch(/^Edited z\.ts/);
    expect(marks[1]).toMatch(/\+2/);
    expect(marks[1]).toMatch(/−1/);
  });

  it('a failed command: the exit code and the first line of output', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    expect(container.querySelector('.vlm-run-exit')?.textContent).toBe('exit 1');
    expect(container.querySelector('.vlm-run-excerpt')?.textContent).toMatch(/not the tsc command/);
    fireEvent.click(container.querySelector('.vlm-run-mark--fail')!);
    expect(useInspect.getState().selected).toBe('f');
  });

  it('a failed read surfaces its reason the same way', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('e')]} />);
    expect(container.querySelector('.vlm-run-excerpt')?.textContent).toMatch(/ENOENT/);
  });

  it('the plan, as its checklist — the one exception', () => {
    const { container } = render(<ExploreGroup members={[tool('p'), tool('a')]} />);
    expect(line().textContent).toMatch(/^Updated the plan, read 1 file/);
    const steps = [...container.querySelectorAll('.vlm-plan-step')];
    expect(steps).toHaveLength(2);
    expect(steps[0]?.getAttribute('data-status')).toBe('completed');
  });

  it('reads, searches and lists never surface', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('b'), tool('x')]} />);
    expect(container.querySelector('.vlm-run-mark')).toBeNull();
  });
});
