import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';

/**
 * One stretch of work is ONE line and nothing sits under it (2026-09-05).
 * A write names its file, a failure carries its exit code, reasoning alone
 * is its duration and first words. The line opens Inspect.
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
      w3: call('w3', 'write_to_file', { path: 'src/z.ts', content: 'a' }),
      wagain: call('wagain', 'write_to_file', { path: 'src/x.ts', content: 'one\ntwo' }),
      r: call('r', 'replace_in_file', { path: 'src/z.ts', diff: '<<<<<<< SEARCH\nold\n=======\nnew\nnewer\n>>>>>>> REPLACE' }),
      x: call('x', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
      f: call('f', 'execute_command', { command: 'npx tsc' }, { status: 'error', isError: true, result: 'Command exited with code 1.\n\nThis is not the tsc command you are looking for\n' }),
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

  it('names the files a write touched, with the stat', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w'), tool('w2')]} />);
    expect(line().textContent).toMatch(/^Read 1 file, created x\.ts, y\.ts/);
    expect(container.querySelector('.vlm-run-stat')?.textContent).toBe('+4');
  });

  it('three writes to one file are one file', () => {
    render(<ExploreGroup members={[tool('w'), tool('wagain'), tool('wagain')]} />);
    expect(line().textContent).toMatch(/^Created x\.ts/);
  });

  it('falls back to a count past two files', () => {
    render(<ExploreGroup members={[tool('w'), tool('w2'), tool('w3')]} />);
    expect(line().textContent).toMatch(/^Created 3 files/);
  });

  it('an edit is its own verb, with removed lines in the stat', () => {
    const { container } = render(<ExploreGroup members={[tool('r')]} />);
    expect(line().textContent).toMatch(/^Edited z\.ts/);
    expect(container.querySelector('.vlm-run-diffstat-del')?.textContent).toBe('−1');
  });

  it('carries the exit code of a failed command', () => {
    const { container } = render(<ExploreGroup members={[tool('x'), tool('f'), tool('a')]} />);
    expect(line().textContent).toMatch(/Ran 2 commands \(1 failed\), read 1 file/);
    expect(container.querySelector('.vlm-run-exit')?.textContent).toBe('exit 1');
  });

  it('ends with what the call in flight is doing, and shimmers', () => {
    useChat.setState({
      toolCalls: { ...useChat.getState().toolCalls, live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }) },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    expect(line().textContent).toMatch(/^Read 1 file — creating index\.html/);
    expect(container.querySelector('.vlm-run-text')?.className).toMatch(/shimmer/);
  });

  it('reasoning alone is its duration and first words', () => {
    render(<ExploreGroup members={[{ kind: 'thinking', text: 'My search blocks were identical to the original.  I need to fix the tags.', startedAt: 1000, endedAt: 4200 }]} />);
    expect(line().textContent).toMatch(/^Thought for 3s — My search blocks were identical/);
  });

  it('opens the stretch in Inspect; nothing sits under the line', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w'), tool('f')]} />);
    fireEvent.click(line());
    expect(useInspect.getState().members).toEqual([tool('a'), tool('w'), tool('f')]);
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(1);
  });

  it('a plan update is a line too; the list itself docks over the composer', () => {
    const { container } = render(<ExploreGroup members={[tool('p'), tool('a')]} />);
    expect(line().textContent).toMatch(/^Updated the plan, read 1 file/);
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(1);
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
    expect(line().textContent).toMatch(/^Delete everything first\?/);
    cleanup();
    render(<ExploreGroup members={[tool('qa')]} />);
    expect(line().textContent).toMatch(/^Delete everything first\? — Yes/);
  });

  it('renders nothing when its tools have not arrived yet', () => {
    const { container } = render(<ExploreGroup members={[tool('zz')]} />);
    expect(container.firstChild).toBeNull();
  });
});
