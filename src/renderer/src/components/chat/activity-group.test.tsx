import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ExploreGroup } from './ExploreGroup';
import { useChat, type ToolCallView } from '@/stores/chat';

/**
 * A stretch of work reads as a shape, not a list. The register is still one
 * line per step; what changed is that the reader meets a sentence first, and
 * that the noise a real turn makes — the same call six times, a one-second
 * pause before each step — is folded into that sentence's row rather than
 * repeated beside it.
 *
 *   ▸ Ran 2 commands (1 failed), read 1 file, created x.ts   ●
 *       ▷ Read app.ts                    ⟳ 1s
 *       ▷ Ran npx tsc                              exit 1
 */

const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  over: Partial<ToolCallView> = {}
): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input, ...over }) as ToolCallView;

const BASE: Record<string, ToolCallView> = {
  a: call('a', 'read_file', { path: 'src/app.ts' }),
  w: call('w', 'write_to_file', { path: 'src/x.ts', content: 'one\ntwo\nthree' }),
  r: call('r', 'replace_in_file', { path: 'src/z.ts', diff: '<<<<<<< SEARCH\nold\n=======\nnew\nnewer\n>>>>>>> REPLACE' }),
  x: call('x', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
  f: call('f', 'execute_command', { command: 'npx tsc' }, { status: 'error', isError: true, result: 'Command exited with code 1.\n\nThis is not the tsc command you are looking for\n' }),
  p: call('p', 'update_plan', { steps: [{ title: 'Add clamp', status: 'completed' }, { title: 'Add the test', status: 'in_progress' }] }, { result: 'Plan 1/2' }),
};

beforeEach(() => {
  cleanup();
  useChat.setState({ toolCalls: { ...BASE } });
});

const tool = (id: string) => ({ kind: 'tool' as const, id });
const buttons = () => screen.getAllByRole('button');
/** The clickable step rows, never the head or the window divider. */
const rows = () => Array.from(document.querySelectorAll('.vlm-run-line')) as HTMLElement[];
const head = () => document.querySelector('.vlm-run-head');
const steps = () => document.querySelector('.vlm-run-steps');

describe('the head', () => {
  it('a stretch gets a sentence, and it counts every call including the repeats', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('w'), tool('f')]} />);
    expect(head()!.textContent).toBe('Ran 1 command (1 failed), read 1 file, created x.ts');
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(2); // head + the fold
    expect(container.querySelector('.vlm-run-head + *')).toBe(steps());
  });

  it('a single step is the line — no sentence standing over one row', () => {
    const { container } = render(<ExploreGroup members={[tool('a')]} />);
    expect(head()).toBeNull();
    expect(container.querySelectorAll('.vlm-run > *')).toHaveLength(1);
  });

  it('a run that failed says so in the sentence and wears the alert', () => {
    render(<ExploreGroup members={[tool('x'), tool('f')]} />);
    expect(head()!.textContent).toBe('Ran 2 commands (1 failed)');
    expect(head()!.className).toMatch(/is-trouble/);
    expect(document.querySelector('.vlm-run-alert')).not.toBeNull();
  });

  it('a clean run wears no alert', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} />);
    expect(head()!.className).not.toMatch(/is-trouble/);
    expect(document.querySelector('.vlm-run-alert')).toBeNull();
  });
});

describe('the fold', () => {
  it('a quiet settled run stays folded; the head opens it', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} />);
    expect(steps()!.className).not.toMatch(/is-open/);
    fireEvent.click(head()!);
    expect(steps()!.className).toMatch(/is-open/);
    fireEvent.click(head()!);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('a run that failed opens itself — the detail is the point', () => {
    render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    expect(steps()!.className).toMatch(/is-open/);
  });

  it('the run the turn is still writing stays open with nothing in flight', () => {
    // The model is thinking or typing between two steps: no call is pending,
    // and keying the fold on that made the progress vanish mid-turn (user
    // report 2026-09-10).
    expect(BASE['a']!.status).toBe('done');
    expect(BASE['w']!.status).toBe('done');
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(steps()!.className).toMatch(/is-open/);
  });

  it('…and folds on its own once the work finishes', () => {
    const { rerender } = render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(steps()!.className).toMatch(/is-open/);
    rerender(<ExploreGroup members={[tool('a'), tool('w')]} growing={false} />);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('a manual fold sticks for the rest of the turn', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    fireEvent.click(head()!);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('a run in flight opens itself — watching it work is the live view', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }),
      },
    });
    render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    expect(steps()!.className).toMatch(/is-open/);
  });
});

describe('the lines', () => {
  it('one per step, in order', () => {
    render(<ExploreGroup members={[tool('a'), tool('w'), tool('f')]} />);
    expect(rows()).toHaveLength(3);
    expect(rows()[0]!.textContent).toMatch(/app\.ts/);
    expect(rows()[1]!.textContent).toMatch(/x\.ts/);
    expect(rows()[2]!.textContent).toMatch(/npx tsc/);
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

  it('a call in flight wears the live label and shows no stat yet', () => {
    useChat.setState({
      toolCalls: { ...BASE, live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }) },
    });
    const { container } = render(<ExploreGroup members={[tool('a'), tool('live')]} />);
    expect(rows()[1]!.className).toMatch(/is-live/);
    // One class for every working row — the same one the subagent header and
    // a streaming thought wear.
    expect(container.querySelectorAll('.vlm-run-text')[1]!.className).toMatch(/vlm-live-label/);
    expect(container.querySelector('.vlm-run-meta')).toBeNull();
  });

  it('a plan update is a line too; the list itself docks over the composer', () => {
    const { container } = render(<ExploreGroup members={[tool('p'), tool('a')]} />);
    expect(rows()).toHaveLength(2);
    expect(container.querySelector('.vlm-todo, ul, ol')).toBeNull();
  });

  it('a question is its own words, and the answer beside them once given', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        q: call('q', 'ask_followup_question', { question: 'Delete everything first?' }),
        qa: call('qa', 'ask_followup_question', { question: 'Delete everything first?' }, { result: 'Yes' }),
      },
    });
    render(<ExploreGroup members={[tool('q')]} />);
    expect(buttons()[0]!.textContent).toMatch(/^Delete everything first\?/);
    cleanup();
    render(<ExploreGroup members={[tool('qa')]} />);
    expect(buttons()[0]!.textContent).toMatch(/^Delete everything first\? — Yes/);
  });

  it('renders nothing when its tools have not arrived yet', () => {
    const { container } = render(<ExploreGroup members={[tool('zz')]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('a call the model repeated', () => {
  it('is one row with a count, not six rows', () => {
    const ids = Array.from({ length: 6 }, (_, i) => `r${i}`);
    useChat.setState({
      toolCalls: Object.fromEntries(ids.map((id) => [id, call(id, 'read_file', { path: 'styles.css' })])),
    });
    const { container } = render(<ExploreGroup members={ids.map(tool)} />);
    expect(rows()).toHaveLength(1);
    expect(head()).toBeNull();
    expect(container.querySelector('.vlm-run-count')!.textContent).toBe('×6');
    expect(container.querySelector('.vlm-run-count')!.className).not.toMatch(/is-fail/);
  });

  it('a failing repeat reads danger — the loop is the finding', () => {
    const ids = ['e0', 'e1', 'e2', 'e3'];
    useChat.setState({
      toolCalls: Object.fromEntries(
        ids.map((id) => [
          id,
          call(id, 'replace_in_file', { path: 'src/card.css' }, { status: 'error', isError: true, result: 'Command exited with code 1.' }),
        ])
      ),
    });
    const { container } = render(<ExploreGroup members={ids.map(tool)} />);
    expect(container.querySelector('.vlm-run-count')!.textContent).toBe('×4');
    expect(container.querySelector('.vlm-run-count')!.className).toMatch(/is-fail/);
  });
});

describe('reasoning', () => {
  const thinking = (text: string, ms: number, live = false) => ({
    kind: 'thinking' as const,
    text,
    startedAt: 1000,
    ...(live ? {} : { endedAt: 1000 + ms }),
  });

  it('a real deliberation is its duration and first words', () => {
    render(<ExploreGroup members={[thinking('My search blocks were identical to the original.  I need to fix the tags.', 8000), tool('a')]} />);
    expect(rows()[0]!.textContent).toMatch(/^Thought for 8s — My search blocks were identical/);
  });

  it('a one-second pause is a chip on the step it led to, not a line of its own', () => {
    const { container } = render(<ExploreGroup members={[thinking('I need to fix the remaining CSS', 3200), tool('a')]} />);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toMatch(/app\.ts/);
    const chip = container.querySelector('.vlm-run-think')!;
    expect(chip.textContent).toBe('3s');
  });

  it('reasoning that stands alone keeps its line and its words', () => {
    render(<ExploreGroup members={[thinking('the only thing that happened', 900)]} />);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toMatch(/^Thought for 1s — the only thing that happened/);
    expect(head()).toBeNull();
  });
});

describe('a long run', () => {
  const wide = () => {
    const ids = Array.from({ length: 12 }, (_, i) => `t${i}`);
    useChat.setState({
      toolCalls: Object.fromEntries(ids.map((id, i) => [id, call(id, 'read_file', { path: `src/f${i}.ts` })])),
    });
    return ids.map(tool);
  };

  it('opens (it is long) and windows its middle', () => {
    const { container } = render(<ExploreGroup members={wide()} />);
    expect(rows()).toHaveLength(7);
    const more = container.querySelector('.vlm-run-more')!;
    expect(more.textContent).toBe('5 more steps');
  });

  it('…and the window opens on request — it is not a ceiling', () => {
    const { container } = render(<ExploreGroup members={wide()} />);
    fireEvent.click(container.querySelector('.vlm-run-more')!);
    expect(rows()).toHaveLength(12);
    expect(container.querySelector('.vlm-run-more')).toBeNull();
  });
});

describe('a step opens in place', () => {
  it('a line discloses its own detail, and closes on a second click', () => {
    // The rail is gone (user call 2026-09-14). A step opens under the line
    // it belongs to, one at a time.
    const { container } = render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    const line = rows()[1]!;
    expect(line.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(line);
    expect(rows()[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('.vlm-run-detail.is-open')).toHaveLength(1);
    fireEvent.click(rows()[1]!);
    expect(rows()[1]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens one step at a time', () => {
    const { container } = render(<ExploreGroup members={[tool('x'), tool('f')]} />);
    fireEvent.click(rows()[0]!);
    fireEvent.click(rows()[1]!);
    expect(container.querySelectorAll('.vlm-run-detail.is-open')).toHaveLength(1);
    expect(rows()[0]!.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not pretend to open a step with nothing under it', () => {
    // An explore-class call is bodyless by design — its card renders a copy
    // of the step line, which is what showed the same sentence twice.
    const { container } = render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    const flat = rows()[0]!;
    expect(flat.getAttribute('aria-expanded')).toBeNull();
    expect(flat.className).toContain('is-flat');
    fireEvent.click(flat);
    expect(container.querySelectorAll('.vlm-run-detail')).toHaveLength(1);
  });

  it('a reasoning line shows its words', () => {
    const { container } = render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'weighing the two shapes', startedAt: 1000, endedAt: 9000 },
          tool('a'),
        ]}
      />
    );
    fireEvent.click(rows()[0]!);
    expect(container.querySelector('.vlm-run-detail-thought')?.textContent).toBe(
      'weighing the two shapes'
    );
  });
});

describe('a question the turn outlived', () => {
  it('never shows the loop placeholder as the reader answer', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        q: call('q', 'ask_followup_question', { question: 'Which file?' }, {
          result: '(handled by agent core)',
        }),
      },
    });
    render(<ExploreGroup members={[tool('q'), tool('a')]} />);
    expect(rows()[0]!.textContent).toContain('Which file?');
    expect(rows()[0]!.textContent).not.toContain('handled by agent core');
  });

  it('shows the answer once the reader gives one', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        q: call('q', 'ask_followup_question', { question: 'Which file?' }, {
          result: 'src/app.ts',
        }),
      },
    });
    render(<ExploreGroup members={[tool('q'), tool('a')]} />);
    expect(rows()[0]!.textContent).toContain('Which file? — src/app.ts');
  });

  it('does not open a step whose card would repeat the line', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        q: call('q', 'ask_followup_question', { question: 'Which file?' }, {
          result: '(handled by agent core)',
        }),
      },
    });
    render(<ExploreGroup members={[tool('q'), tool('a')]} />);
    expect(rows()[0]!.getAttribute('aria-expanded')).toBeNull();
  });
});
