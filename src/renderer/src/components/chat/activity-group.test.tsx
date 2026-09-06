import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';

/**
 * Every step of a stretch is its own line and nothing sits under any of
 * them (2026-09-06). A write carries its stat, a failure its exit code,
 * reasoning its duration and first words. A line opens Inspect on that step.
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
      w: call('w', 'write_to_file', { path: 'src/x.ts', content: 'one\ntwo\nthree' }),
      r: call('r', 'replace_in_file', { path: 'src/z.ts', diff: '<<<<<<< SEARCH\nold\n=======\nnew\nnewer\n>>>>>>> REPLACE' }),
      x: call('x', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
      f: call('f', 'execute_command', { command: 'npx tsc' }, { status: 'error', isError: true, result: 'Command exited with code 1.\n\nThis is not the tsc command you are looking for\n' }),
      p: call('p', 'update_plan', { steps: [{ title: 'Add clamp', status: 'completed' }, { title: 'Add the test', status: 'in_progress' }] }, { result: 'Plan 1/2' }),
    },
  });
});

const tool = (id: string) => ({ kind: 'tool' as const, id });
const lines = () => screen.getAllByRole('button');

describe('the lines', () => {
  it('one per step, in order, nothing beneath', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w'), tool('f')]} />);
    const rows = lines();
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/app\.ts/);
    expect(rows[1]!.textContent).toMatch(/x\.ts/);
    expect(rows[2]!.textContent).toMatch(/npx tsc/);
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(3);
    expect(container.querySelector('.vlm-run-line + :not(.vlm-run-line)')).toBeNull();
  });

  it('a write carries its stat, an edit its removed lines', () => {
    const { container } = render(<ExploreGroup members={[tool('w'), tool('r')]} />);
    const metas = container.querySelectorAll('.vlm-run-meta');
    expect(metas[0]!.textContent).toBe('+3');
    expect(metas[1]!.textContent).toBe('+2 −1');
    expect(metas[0]!.className).toMatch(/is-add/);
  });

  it('a command carries its exit code', () => {
    const { container } = render(<ExploreGroup members={[tool('x'), tool('f')]} />);
    const metas = container.querySelectorAll('.vlm-run-meta');
    expect(metas[0]!.textContent).toBe('exit 0');
    expect(metas[1]!.textContent).toBe('exit 1');
    expect(metas[1]!.className).toMatch(/is-fail/);
  });

  it('a call in flight shimmers and shows no stat yet', () => {
    useChat.setState({
      toolCalls: { ...useChat.getState().toolCalls, live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }) },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    expect(lines()[1]!.className).toMatch(/is-live/);
    expect(container.querySelectorAll('.vlm-run-text')[1]!.className).toMatch(/shimmer/);
    expect(container.querySelector('.vlm-run-meta')).toBeNull();
  });

  it('reasoning is its duration and first words', () => {
    render(<ExploreGroup members={[{ kind: 'thinking', text: 'My search blocks were identical to the original.  I need to fix the tags.', startedAt: 1000, endedAt: 4200 }, tool('a')]} />);
    expect(lines()[0]!.textContent).toMatch(/^Thought for 3s — My search blocks were identical/);
  });

  it('a line opens the stretch in Inspect with that step picked', () => {
    render(<ExploreGroup members={[{ kind: 'thinking', text: 'hm', startedAt: 1, endedAt: 2 }, tool('a'), tool('w')]} />);
    fireEvent.click(lines()[2]!);
    expect(useInspect.getState().members).toHaveLength(3);
    expect(useInspect.getState().selected).toBe('w');
    fireEvent.click(lines()[0]!);
    expect(useInspect.getState().selected).toBe('t0');
  });

  it('a plan update is a line too; the list itself docks over the composer', () => {
    const { container } = render(<ExploreGroup members={[tool('p'), tool('a')]} />);
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(2);
    expect(container.querySelector('.vlm-todo, ul, ol')).toBeNull();
  });

  it('a question is its own words, and the answer beside them once given', () => {
    useChat.setState({
      toolCalls: {
        ...useChat.getState().toolCalls,
        q: call('q', 'ask_followup_question', { question: 'Delete everything first?' }),
        qa: call('qa', 'ask_followup_question', { question: 'Delete everything first?' }, { result: 'Yes' }),
      },
    });
    render(<ExploreGroup members={[tool('q')]} />);
    expect(lines()[0]!.textContent).toMatch(/^Delete everything first\?/);
    cleanup();
    render(<ExploreGroup members={[tool('qa')]} />);
    expect(lines()[0]!.textContent).toMatch(/^Delete everything first\? — Yes/);
  });

  it('renders nothing when its tools have not arrived yet', () => {
    const { container } = render(<ExploreGroup members={[tool('zz')]} />);
    expect(container.firstChild).toBeNull();
  });
});
