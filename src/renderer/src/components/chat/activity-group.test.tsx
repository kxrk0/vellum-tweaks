import { describe, it, expect, beforeEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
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

describe('the orb', () => {
  const orb = () => document.querySelector('.vlm-run-orb');
  const lead = () => document.querySelector('.vlm-run-lead');
  const chev = () => document.querySelector('.vlm-run-chev');

  it('is there while the TURN is writing, with every call settled', () => {
    // The screenshot that found this (2026-09-22): a streaming turn, the run's
    // calls all done, the model thinking — and no mark anywhere. Keyed on
    // `run.live` alone the orb is present only while a call is actually
    // executing, which is the narrow part of a turn, and it is the thinking
    // state the orb is FOR. Same fact `run.live` got wrong for the fold on
    // 2026-09-10.
    expect(BASE['a']!.status).toBe('done');
    expect(BASE['w']!.status).toBe('done');
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(orb()).not.toBeNull();
  });

  it('is there while a call of its own is in flight, turn or no turn', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        busy: call('busy', 'execute_command', { command: 'npm test' }, { status: 'running' }),
      },
    });
    render(<ExploreGroup members={[tool('a'), tool('busy')]} growing={false} />);
    expect(orb()).not.toBeNull();
  });

  it('and gone the moment the run is settled and the turn has moved on', () => {
    // Motion here means work in progress and nothing else: a frozen canvas on
    // every finished stretch would put a permanent mark on every row.
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing={false} />);
    expect(orb()).toBeNull();
  });

  it('says nothing about the fold — the steps stay shut either way', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(orb()).not.toBeNull();
    expect(steps()!.className).not.toMatch(/is-open/);
  });
});

describe('the fold', () => {
  /**
   * CLOSED until somebody opens it (user call 2026-09-22).
   *
   * Three rules lived here before, each an attempt to guess the moment a
   * reader wants the steps, and each moved the page under them: `growing`
   * folded a run mid-work when the model typed a sentence (2026-09-14),
   * `wasGrowing && turnStreaming` left a long turn a wall of open runs
   * (2026-09-21), and `run.live` opened a dozen stretches on a design loop
   * and shut each the instant its last call landed. The steps flowing past
   * while the work happens is what the register exists to avoid.
   */
  it('a quiet settled run stays folded; the head opens it', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} />);
    expect(steps()!.className).not.toMatch(/is-open/);
    fireEvent.click(head()!);
    expect(steps()!.className).toMatch(/is-open/);
    fireEvent.click(head()!);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('a run that failed folds like the rest, and its head says so', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    expect(steps()!.className).not.toMatch(/is-open/);
    expect(container.querySelector('.vlm-run-head-text')!.textContent).toContain('1 failed');
  });

  it('the run the turn is still writing stays FOLDED', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('a call still in flight does not open it either', () => {
    useChat.setState({
      toolCalls: {
        ...BASE,
        busy: call('busy', 'execute_command', { command: 'npm test' }, { status: 'running' }),
      },
    });
    render(<ExploreGroup members={[tool('a'), tool('busy')]} growing={false} />);
    expect(steps()!.className).not.toMatch(/is-open/);
  });

  it('and one the reader opened stays open when the work finishes', () => {
    // The other half of "nothing auto-folds": the page must not move under a
    // reader who has just opened it to read something.
    useChat.setState({
      toolCalls: {
        ...BASE,
        live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'running' }),
      },
    });
    const { rerender } = render(<ExploreGroup members={[tool('a'), tool('live')]} growing />);
    fireEvent.click(head()!);
    expect(steps()!.className).toMatch(/is-open/);

    useChat.setState({
      toolCalls: {
        ...BASE,
        live: call('live', 'write_to_file', { path: 'index.html', content: '<html>' }, { status: 'done' }),
      },
    });
    rerender(<ExploreGroup members={[tool('a'), tool('live')]} growing={false} />);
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
    expect(rows()[0]!.textContent).toMatch(/^Delete everything first\?/);
    cleanup();
    render(<ExploreGroup members={[tool('qa')]} />);
    expect(rows()[0]!.textContent).toMatch(/^Delete everything first\? — Yes/);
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

describe('one row, one wording', () => {
  // The wording used to REEL: an absolutely positioned copy of the old
  // sentence rolled out while the new one waited on a delay and rolled in.
  // Two wordings in one clipped row separated only by a timer, and a second
  // change inside that window put both on screen at once — the overlap that
  // kept coming back (user reports 2026-09-14, 2026-09-21). A row is a basic
  // indicator now, so the wording simply IS the text.
  const call = (over: Record<string, unknown>) => ({
    id: 'w1',
    name: 'write_to_file',
    status: 'running',
    partialJson: '',
    ...over,
  });

  it('holds exactly one sentence, before and after a change', () => {
    useChat.setState({ toolCalls: { w1: call({ finalInput: { reason: 'Creating file' } }) } } as never);
    const { container, rerender } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />
    );
    expect(container.querySelectorAll('.vlm-run-text')).toHaveLength(1);
    expect(container.querySelector('.vlm-run-text')!.textContent).toBe('Creating file');

    useChat.setState({
      toolCalls: { w1: call({ finalInput: { reason: 'Creating index.html' } }) },
    } as never);
    rerender(<ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />);

    // The whole of the bug: two of these could be mounted at once.
    expect(container.querySelectorAll('.vlm-run-text')).toHaveLength(1);
    expect(container.querySelector('.vlm-run-text')!.textContent).toBe('Creating index.html');
  });

  it('leaves no reel behind for a stylesheet to animate', () => {
    useChat.setState({ toolCalls: { w1: call({ finalInput: { reason: 'Creating file' } }) } } as never);
    const { container, rerender } = render(
      <ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />
    );
    useChat.setState({
      toolCalls: { w1: call({ finalInput: { reason: 'Creating index.html' } }) },
    } as never);
    rerender(<ExploreGroup members={[{ kind: 'tool', id: 'w1' }]} growing />);
    expect(container.querySelector('.vlm-run-slot-in')).toBeNull();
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

describe('a step is a basic indicator', () => {
  // No disclosure, no body, nothing under the line (user call 2026-09-21).
  // The one thing a click can still do is what `explore-tools.ts` already
  // wrote down for itself: open the file.
  it('never renders a detail under a step', () => {
    const { container } = render(<ExploreGroup members={[tool('a'), tool('f'), tool('w')]} />);
    fireEvent.click(rows()[1]!);
    expect(container.querySelectorAll('.vlm-run-detail')).toHaveLength(0);
    expect(container.querySelector('.vlm-run-open-chev')).toBeNull();
  });

  it('no step claims to expand', () => {
    render(<ExploreGroup members={[tool('a'), tool('f'), tool('w'), tool('p')]} />);
    for (const row of rows()) expect(row.getAttribute('aria-expanded')).toBeNull();
  });

  it('a row that names a file is a button; one that does not is plain text', () => {
    render(<ExploreGroup members={[tool('a'), tool('f')]} />);
    // read_file src/app.ts — clickable.
    expect(rows()[0]!.tagName).toBe('BUTTON');
    expect(rows()[0]!.className).not.toContain('is-flat');
    // execute_command npx tsc — nothing to open.
    expect(rows()[1]!.tagName).toBe('DIV');
    expect(rows()[1]!.className).toContain('is-flat');
  });

  it('clicking a file row asks for the peek', () => {
    const seen: string[] = [];
    const onPeek = (e: Event) => seen.push((e as CustomEvent<{ path: string }>).detail.path);
    window.addEventListener('vlm:peek-file', onPeek);
    try {
      render(<ExploreGroup members={[tool('w')]} />);
      fireEvent.click(rows()[0]!);
      expect(seen).toEqual(['src/x.ts']);
    } finally {
      window.removeEventListener('vlm:peek-file', onPeek);
    }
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

/**
 * Where it stands.
 *
 * `margin-left: auto` put the orb at the far right of the head, adrift from
 * the sentence and from the chevron — user screenshots, 2026-09-22, with the
 * mark floating alone against the right edge. It leads the row now: while the
 * run is live the orb IS the leading glyph, and when it settles the chevron
 * takes the slot back.
 *
 * The slot is the part that has to hold. A live indicator that resizes its own
 * box moves the text beside it every time work starts and stops, which is the
 * one thing the loading-feedback guidance says not to do — so both states sit
 * in a fixed `.vlm-run-lead`, and only its contents change.
 */
describe('the orb leads the row', () => {
  const lead = () => document.querySelector('.vlm-run-lead');
  const orb = () => document.querySelector('.vlm-run-orb');
  const chev = () => document.querySelector('.vlm-run-chev');

  it('stands in the leading slot while the run is live, and the chevron steps out', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(lead()).not.toBeNull();
    expect(lead()!.contains(orb())).toBe(true);
    expect(chev()).toBeNull();
  });

  it('and hands the slot back when it settles', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing={false} />);
    expect(orb()).toBeNull();
    expect(lead()!.contains(chev())).toBe(true);
  });

  it('the slot is there in both states, so the sentence never moves', () => {
    const { unmount } = render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(lead()).not.toBeNull();
    unmount();
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing={false} />);
    expect(lead()).not.toBeNull();
  });

  it('and the head says it is busy, for a reader that cannot see the motion', () => {
    render(<ExploreGroup members={[tool('a'), tool('w')]} growing />);
    expect(document.querySelector('.vlm-run-head')!.getAttribute('aria-busy')).toBe('true');
  });
});
