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
  });

  it('paints the two halves of a stat apart', () => {
    // One span carried `+0 −7` with `is-add` on it, and that class is
    // `var(--success)` — so the removal count was green (user screenshot,
    // 2026-09-19).
    const { container } = render(<ExploreGroup members={[tool('r')]} />);
    const meta = container.querySelector('.vlm-run-meta')!;
    expect(meta.className).not.toMatch(/is-add/);
    expect(meta.querySelector('.vlm-run-diffstat-add')!.textContent).toBe('+2');
    expect(meta.querySelector('.vlm-run-diffstat-del')!.textContent).toBe('−1');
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

describe("a skill's own tools", () => {
  it('wears its own mark and says what it did', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'design_audit', status: 'done', partialJson: '', finalInput: { files: 'index.html' } },
        b: { id: 'b', name: 'design_contrast', status: 'done', partialJson: '', finalInput: { ink: '#fff', surface: '#000' } },
      },
    } as never);
    const { container } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'a' }, { kind: 'tool', id: 'b' }]} />
    );
    const lines = Array.from(container.querySelectorAll('.vlm-run-line'));
    expect(lines[0]!.textContent).toContain('Audited the design');
    expect(lines[1]!.textContent).toContain('Measured contrast');
    // A skill's tool is not a file read, and it must not wear that glyph.
    expect(lines[0]!.querySelector('svg')).not.toBeNull();
  });
});

describe('the slot, scoped to one row', () => {
  // The work under a row keeps moving — a write streams its path in, a failed
  // edit is retried and the same row becomes the one that worked. That change
  // happens IN the row now: the old wording reels out while the new reels in
  // (user call 2026-09-14). Nothing is removed from the run to make it happen.
  const call = (over: Record<string, unknown>) => ({
    id: 'w1',
    name: 'write_to_file',
    status: 'running',
    partialJson: '',
    ...over,
  });

  it('keeps the outgoing wording mounted while the new one arrives', () => {
    useChat.setState({ toolCalls: { w1: call({ finalInput: { reason: 'Creating file' } }) } } as never);
    const { container, rerender } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />
    );
    expect(container.querySelector('.vlm-run-slot-in')!.textContent).toBe('Creating file');
    expect(container.querySelector('.vlm-run-slot-out')).toBeNull();

    useChat.setState({
      toolCalls: { w1: call({ finalInput: { reason: 'Creating index.html' } }) },
    } as never);
    rerender(<ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />);

    expect(container.querySelector('.vlm-run-slot-in')!.textContent).toBe('Creating index.html');
    // Both are mounted for the length of the handoff, but only one is ever
    // VISIBLE: the incoming line wears `is-handoff`, whose animation starts
    // after the outgoing one has finished leaving. Running them together is
    // what smeared two half-lines into one unreadable row — and a live row is
    // painted through a background-clip gradient, so neither half had an
    // opaque fill to hide the other (user screenshot 2026-09-14).
    expect(container.querySelector('.vlm-run-slot-out')!.textContent).toBe('Creating file');
    expect(container.querySelector('.vlm-run-slot-in')!.className).toContain('is-handoff');
  });

  it('a row appearing for the first time does not wait for a handoff', () => {
    useChat.setState({ toolCalls: { w1: call({ finalInput: { reason: 'Creating file' } }) } } as never);
    const { container } = render(<ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />);
    // Without this the delayed animation held an empty box for 240ms on every
    // new step — a handoff from nothing.
    expect(container.querySelector('.vlm-run-slot-in')!.className).not.toContain('is-handoff');
  });

  it('leaves a row alone when its wording did not change', () => {
    useChat.setState({ toolCalls: { w1: call({ finalInput: { reason: 'Creating file' } }) } } as never);
    const { container, rerender } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />
    );
    rerender(<ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />);
    expect(container.querySelector('.vlm-run-slot-out')).toBeNull();
  });
});

describe('a live run keeps every step', () => {
  // For two days the live view showed ONE write, ONE command and ONE plan
  // update — the newest of each — and removed the rest as they were replaced.
  // Watched rather than reasoned about, that is a list deleting itself while
  // you read it (user screenshot 2026-09-14: "slot gibi kayıyor kayboluyor…
  // çok fazla eksik oluyor ve boş duruyor").
  const live = () => {
    useChat.setState({
      toolCalls: {
        p1: { id: 'p1', name: 'update_plan', status: 'done', partialJson: '', finalInput: { steps: [] } },
        w1: { id: 'w1', name: 'write_to_file', status: 'done', partialJson: '', finalInput: { path: 'a.html' } },
        r1: { id: 'r1', name: 'read_file', status: 'done', partialJson: '', finalInput: { path: 'b.ts' } },
        w2: { id: 'w2', name: 'write_to_file', status: 'done', partialJson: '', finalInput: { path: 'c.css' } },
        c1: { id: 'c1', name: 'execute_command', status: 'running', partialJson: '', finalInput: { command: 'npm test' } },
      },
    } as never);
    return ['p1', 'w1', 'r1', 'w2', 'c1'].map((id) => ({ kind: 'tool' as const, id }));
  };

  it('draws all five while it is being written', () => {
    const { container } = render(<ExploreGroup members={live()} growing />);
    expect(container.querySelectorAll('.vlm-run-line')).toHaveLength(5);
  });

  it('draws the same five once it settles', () => {
    const { container } = render(<ExploreGroup members={live()} />);
    expect(container.querySelectorAll('.vlm-run-line')).toHaveLength(5);
  });

  it('does not fold the middle of a run that is still growing', () => {
    useChat.setState({
      toolCalls: Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [
          `t${i}`,
          { id: `t${i}`, name: 'read_file', status: 'done', partialJson: '', finalInput: { path: `f${i}.ts` } },
        ])
      ),
    } as never);
    const members = Array.from({ length: 12 }, (_, i) => ({ kind: 'tool' as const, id: `t${i}` }));
    const growing = render(<ExploreGroup members={members} growing />);
    expect(growing.container.querySelector('.vlm-run-more')).toBeNull();
    expect(growing.container.querySelectorAll('.vlm-run-line')).toHaveLength(12);
    cleanup();
    // Settled, the window is back: the record is complete, the view is not a wall.
    const settled = render(<ExploreGroup members={members} />);
    expect(settled.container.querySelector('.vlm-run-more')).not.toBeNull();
  });
});

describe('a running step', () => {
  it('turns a ring instead of counting seconds at you', () => {
    useChat.setState({
      toolCalls: {
        a: { id: 'a', name: 'write_to_file', status: 'running', partialJson: '', finalInput: { path: 'index.html' }, createdAt: Date.now() - 7000 },
      },
    } as never);
    const { container } = render(<ExploreGroup members={[tool('a'), tool('a')]} growing />);
    const spin = container.querySelector('.vlm-run-spin');
    expect(spin).not.toBeNull();
    // The seconds are not lost — they are where they do not move the eye.
    expect(spin!.getAttribute('title')).toMatch(/^\d+s$/);
    expect(container.querySelector('.vlm-tool-elapsed')).toBeNull();
  });
});

describe('reasoning', () => {
  const thinking = (text: string, ms: number, live = false) => ({
    kind: 'thinking' as const,
    text,
    startedAt: 1000,
    ...(live ? {} : { endedAt: 1000 + ms }),
  });

  it('a real deliberation is a disclosure, not a run line', () => {
    // The words used to ride on the row as a clipped excerpt. They live in the
    // panel now — the same panel the answer's own thought gets (user call
    // 2026-09-14, "thinking raw hala aynı").
    const { container } = render(
      <ExploreGroup
        members={[
          thinking('My search blocks were identical to the original.  I need to fix the tags.', 8000),
          tool('a'),
        ]}
      />
    );
    const headEl = container.querySelector('.vlm-think-head')!;
    expect(headEl.textContent).toBe('Thought for 8s');
    expect(container.querySelector('.vlm-think-prose')!.textContent).toMatch(
      /My search blocks were identical/
    );
    // And it is not one of the step rows any more.
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toMatch(/app\.ts/);
  });

  it('a one-second pause is a chip on the step it led to, not a line of its own', () => {
    const { container } = render(<ExploreGroup members={[thinking('I need to fix the remaining CSS', 3200), tool('a')]} />);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toMatch(/app\.ts/);
    const chip = container.querySelector('.vlm-run-think')!;
    expect(chip.textContent).toBe('3s');
  });

  it('reasoning that stands alone keeps its place and its words', () => {
    const { container } = render(<ExploreGroup members={[thinking('the only thing that happened', 900)]} />);
    expect(rows()).toHaveLength(0);
    expect(container.querySelector('.vlm-think-head')!.textContent).toBe('Thought for 1s');
    expect(container.querySelector('.vlm-think-prose')!.textContent).toBe(
      'the only thing that happened'
    );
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

  it('a thought opens and closes on its own header', () => {
    const { container } = render(
      <ExploreGroup
        members={[
          { kind: 'thinking', text: 'weighing the two shapes', startedAt: 1000, endedAt: 9000 },
          tool('a'),
        ]}
      />
    );
    const headEl = container.querySelector('.vlm-think-head')!;
    expect(container.querySelector('.vlm-think-collapse')!.className).not.toContain('is-open');
    fireEvent.click(headEl);
    expect(container.querySelector('.vlm-think-collapse')!.className).toContain('is-open');
    expect(container.querySelector('.vlm-think-prose')!.textContent).toBe(
      'weighing the two shapes'
    );
    fireEvent.click(headEl);
    expect(container.querySelector('.vlm-think-collapse')!.className).not.toContain('is-open');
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
