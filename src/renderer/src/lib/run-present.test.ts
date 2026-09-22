// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import type { ToolCallView } from '@/stores/chat';
import type { ActivityMember } from './activity-run';
import {
  presentRun,
  windowRun,
  runNeedsHeader,
  signatureOf,
  type RunStep,
} from './run-present';

/**
 * The run's presentation rules: repeats fold into a count, a short thought
 * becomes a chip on the step it led to, and a run long enough to be a wall
 * gets a window. Nothing here hides a call — `tools` always carries every one.
 */

const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  over: Partial<ToolCallView> = {}
): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input, ...over }) as ToolCallView;

const calls = (...list: ToolCallView[]): Record<string, ToolCallView> =>
  Object.fromEntries(list.map((c) => [c.id, c]));

const tool = (id: string): ActivityMember => ({ kind: 'tool', id });
const think = (text: string, ms: number, live = false): ActivityMember => ({
  kind: 'thinking',
  text,
  startedAt: 1_000,
  ...(live ? {} : { endedAt: 1_000 + ms }),
});

const ids = (steps: RunStep[]) => steps.map((s) => (s.kind === 'tool' ? s.ids.join('+') : s.key));

describe('signatureOf', () => {
  it('is the name, the target and the outcome', () => {
    const a = signatureOf(call('a', 'read_file', { path: 'src/app.ts' }));
    const b = signatureOf(call('b', 'read_file', { path: 'src/app.ts' }));
    expect(a).toBe(b);
  });

  it('separates two calls that differ in name, target or outcome', () => {
    const base = signatureOf(call('a', 'read_file', { path: 'src/app.ts' }));
    expect(signatureOf(call('b', 'read_file', { path: 'src/other.ts' }))).not.toBe(base);
    expect(signatureOf(call('c', 'list_files', { path: 'src/app.ts' }))).not.toBe(base);
    const failed = call('d', 'read_file', { path: 'src/app.ts' }, { status: 'error', isError: true });
    expect(signatureOf(failed)).not.toBe(base);
  });

  it('reads a command as the target when there is no path', () => {
    const a = signatureOf(call('a', 'execute_command', { command: 'npm test' }));
    const b = signatureOf(call('b', 'execute_command', { command: 'npm test' }));
    const c = signatureOf(call('c', 'execute_command', { command: 'npm run lint' }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('the same call twice', () => {
  it('folds consecutive repeats into one step with a count', () => {
    const members = [tool('r1'), tool('r2'), tool('r3')];
    const run = presentRun(members, calls(
      call('r1', 'read_file', { path: 'styles.css' }),
      call('r2', 'read_file', { path: 'styles.css' }),
      call('r3', 'read_file', { path: 'styles.css' })
    ));
    expect(run.steps).toHaveLength(1);
    const step = run.steps[0]!;
    expect(step.kind).toBe('tool');
    if (step.kind !== 'tool') return;
    expect(step.count).toBe(3);
    expect(step.ids).toEqual(['r1', 'r2', 'r3']);
    // The most recent call is the one whose state the row shows.
    expect(step.id).toBe('r3');
    expect(runNeedsHeader(run)).toBe(false);
  });

  it('leaves a call that repeats non-consecutively alone', () => {
    const run = presentRun(
      [tool('a'), tool('b'), tool('c')],
      calls(
        call('a', 'read_file', { path: 'a.ts' }),
        call('b', 'read_file', { path: 'b.ts' }),
        call('c', 'read_file', { path: 'a.ts' })
      )
    );
    expect(run.steps).toHaveLength(3);
    expect(ids(run.steps)).toEqual(['a', 'b', 'c']);
  });

  it('a failed step that is retried to success is ONE row that took attempts', () => {
    const run = presentRun(
      [tool('a'), tool('b'), tool('c'), tool('d')],
      calls(
        call('a', 'replace_in_file', { path: 'x.ts' }),
        call('b', 'replace_in_file', { path: 'x.ts' }, { status: 'error', isError: true }),
        call('c', 'replace_in_file', { path: 'x.ts' }, { status: 'error', isError: true }),
        call('d', 'replace_in_file', { path: 'x.ts' })
      )
    );
    // The two failures fold into one row, and the success takes that row over:
    // the first edit, then the edit that needed three goes.
    expect(run.steps).toHaveLength(2);
    const retried = run.steps[1]!;
    expect(retried.kind).toBe('tool');
    if (retried.kind !== 'tool') throw new Error('unreachable');
    expect(retried.count).toBe(1);
    expect(retried.retries).toBe(2);
    // The row is the one that failed — same element, new outcome.
    expect(retried.key).toBe('b');
    expect(retried.id).toBe('d');
    // Nothing is hidden: the header still counts both failures, and Inspect
    // still addresses every call.
    expect(run.failed).toBe(2);
    expect(retried.ids).toEqual(['b', 'c', 'd']);
  });

  it('recognises a retry that used a DIFFERENT command for the same intent', () => {
    // The shape the first version missed (user screenshot 2026-09-14): the row
    // shows `reason`, so two different commands with one intent read as the
    // same sentence twice — `exit 2` above `exit 0`.
    const intent = 'Dosyanın diskte gerçekten var olduğunu doğruluyorum';
    const run = presentRun(
      [tool('a'), tool('b')],
      calls(
        call(
          'a',
          'execute_command',
          { command: 'test -f index.html', reason: intent },
          { status: 'error', isError: true }
        ),
        call('b', 'execute_command', { command: 'ls -l index.html', reason: intent })
      )
    );
    expect(run.steps).toHaveLength(1);
    const only = run.steps[0]!;
    if (only.kind !== 'tool') throw new Error('unreachable');
    expect(only.retries).toBe(1);
    expect(only.ids).toEqual(['a', 'b']);
    expect(run.failed).toBe(1);
  });

  it('the same file with a different stated intent stays two steps', () => {
    const run = presentRun(
      [tool('a'), tool('b')],
      calls(
        call(
          'a',
          'replace_in_file',
          { path: 'x.ts', reason: 'Renaming the handler' },
          { status: 'error', isError: true }
        ),
        call('b', 'execute_command', { command: 'npm test', reason: 'Running the suite' })
      )
    );
    expect(run.steps).toHaveLength(2);
  });

  it('a second failure is not a retry — only err → ok merges', () => {
    const run = presentRun(
      [tool('a'), tool('b')],
      calls(
        call('a', 'replace_in_file', { path: 'x.ts' }, { status: 'error', isError: true }),
        call('b', 'execute_command', { command: 'npm test' }, { status: 'error', isError: true })
      )
    );
    expect(run.steps).toHaveLength(2);
    expect(run.steps.every((s) => s.kind === 'tool' && s.retries === 0)).toBe(true);
  });

  it('success on a DIFFERENT target is its own step, not a retry', () => {
    const run = presentRun(
      [tool('a'), tool('b')],
      calls(
        call('a', 'replace_in_file', { path: 'x.ts' }, { status: 'error', isError: true }),
        call('b', 'replace_in_file', { path: 'y.ts' })
      )
    );
    expect(run.steps).toHaveLength(2);
  });

  it('counts every call for the header, not every row', () => {
    const run = presentRun(
      [tool('r1'), tool('r2')],
      calls(
        call('r1', 'read_file', { path: 'styles.css' }),
        call('r2', 'read_file', { path: 'styles.css' })
      )
    );
    expect(run.steps).toHaveLength(1);
    expect(run.tools).toHaveLength(2);
  });
});

describe('thinking', () => {
  it('a short thought becomes a chip on the step it led to', () => {
    const run = presentRun(
      [think('one', 1200), tool('a'), think('two', 900), tool('b')],
      calls(call('a', 'read_file', { path: 'a.ts' }), call('b', 'read_file', { path: 'b.ts' }))
    );
    expect(run.steps).toHaveLength(2);
    expect(run.steps.every((s) => s.kind === 'tool')).toBe(true);
    const first = run.steps[0]!;
    if (first.kind !== 'tool') return;
    expect(first.thought).toEqual({ secs: 1, count: 1 });
    const second = run.steps[1]!;
    if (second.kind !== 'tool') return;
    expect(second.thought).toEqual({ secs: 1, count: 1 });
  });

  it('sums the pauses that piled up before one step', () => {
    const run = presentRun(
      [think('a', 1100), think('b', 1200), tool('t')],
      calls(call('t', 'read_file', { path: 'a.ts' }))
    );
    const step = run.steps[0]!;
    if (step.kind !== 'tool') throw new Error('expected a tool step');
    expect(step.thought).toEqual({ secs: 2, count: 2 });
  });

  it('a real deliberation keeps its own line', () => {
    const run = presentRun(
      [think('a long look at the problem', 12_000), tool('a')],
      calls(call('a', 'read_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['thinking', 'tool']);
  });

  it('a thought still arriving keeps its own line', () => {
    const run = presentRun([think('mid-word', 0, true), tool('a')], calls(call('a', 'read_file', { path: 'a.ts' })));
    expect(run.steps.map((s) => s.kind)).toEqual(['thinking', 'tool']);
  });

  it('reasoning that stands alone is content, not a chip', () => {
    const run = presentRun([think('the only thing that happened', 900)], {});
    expect(run.steps).toHaveLength(1);
    expect(run.steps[0]!.kind).toBe('thinking');
    expect(runNeedsHeader(run)).toBe(false);
  });

  it('a turn that ends mid-thought still says so', () => {
    const run = presentRun(
      [tool('a'), think('trailing', 800)],
      calls(call('a', 'read_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['tool', 'thinking']);
    const last = run.steps[1]!;
    if (last.kind !== 'thinking') return;
    expect(last.text).toBe('trailing');
  });
});

describe('state', () => {
  it('reports the calls still in flight', () => {
    const run = presentRun(
      [tool('a'), tool('b')],
      calls(
        call('a', 'read_file', { path: 'a.ts' }),
        call('b', 'write_to_file', { path: 'b.ts' }, { status: 'running' })
      )
    );
    expect(run.live).toBe(true);
  });

  it('ignores a call the store has not seen', () => {
    const run = presentRun([tool('a'), tool('ghost')], calls(call('a', 'read_file', { path: 'a.ts' })));
    expect(run.steps).toHaveLength(1);
    expect(run.tools).toHaveLength(1);
  });
});

describe('the window', () => {
  const many = (n: number): RunStep[] =>
    Array.from({ length: n }, (_, i) => ({
      kind: 'tool' as const,
      key: `k${i}`,
      sig: `s${i}`,
      id: `k${i}`,
      ids: [`k${i}`],
      count: 1,
      thought: null,
    }));

  it('shows a short run whole', () => {
    expect(windowRun(many(8), false)).toEqual({ head: many(8), tail: [], hidden: 0 });
  });

  it('keeps the head and the tail of a long one, and counts the middle', () => {
    const view = windowRun(many(20), false);
    expect(view.head).toHaveLength(3);
    expect(view.tail).toHaveLength(4);
    expect(view.hidden).toBe(13);
    expect(view.head[0]!.key).toBe('k0');
    expect(view.tail[3]!.key).toBe('k19');
  });

  it('showAll is a window, not a ceiling', () => {
    const view = windowRun(many(20), true);
    expect(view.head).toHaveLength(20);
    expect(view.hidden).toBe(0);
  });
});

describe('a live run is the work, not the reasoning between it', () => {
  // The screenshots that prompted this: a running turn showed four
  // `Thought for 1s — …` rows and one call, and the same conversation reopened
  // after a restart showed the calls the thoughts had pushed out of the
  // window (user report 2026-09-14, gpt-oss:120b).
  it('demotes a short thought to a chip on the step it led to, live included', () => {
    const run = presentRun(
      [think('deciding', 1_200), tool('a')],
      calls(call('a', 'read_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['tool']);
    const step = run.steps[0]!;
    if (step.kind !== 'tool') throw new Error('expected a tool step');
    expect(step.thought).toEqual({ secs: 1, count: 1 });
  });

  it('leaves nothing blank in between: the pause holds a line until the call arrives', () => {
    const waiting = presentRun([think('deciding', 1_200)], {});
    expect(waiting.steps.map((s) => s.kind)).toEqual(['thinking']);
  });

  it('keeps a thought that is still arriving on its own line', () => {
    const run = presentRun([think('mid-sentence', 800, true)], {});
    const step = run.steps[0]!;
    if (step.kind !== 'thinking') throw new Error('expected a thinking step');
    expect(step.endedAt).toBeUndefined();
  });

  it('still gives a long deliberation its own line', () => {
    const run = presentRun(
      [think('a real think', 12_000), tool('a')],
      calls(call('a', 'read_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['thinking', 'tool']);
  });

  it('rolls several short pauses into one chip, not one per pause', () => {
    const run = presentRun(
      [think('one', 900), think('two', 900), tool('a')],
      calls(call('a', 'write_to_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['tool']);
    const step = run.steps[0]!;
    if (step.kind !== 'tool') throw new Error('expected a tool step');
    expect(step.thought).toEqual({ secs: 2, count: 2 });
  });
});

describe('a burst of reasoning', () => {
  it('is one deliberation, not six', () => {
    // A model that reasons in bursts emits several thinking blocks with
    // nothing between them; the stream split one thought, it did not have
    // six (user report 2026-09-14: "6 7 defa aynı anda tekrar tekrar
    // geliyormuş gibi").
    const run = presentRun(
      [think('first', 900), think('second', 900), think('third', 900)],
      {}
    );
    expect(run.steps).toHaveLength(1);
    const step = run.steps[0]!;
    if (step.kind !== 'thinking') throw new Error('expected a thinking step');
    expect(step.text).toBe('first\nsecond\nthird');
  });

  it('keeps its key, so the line is the same element throughout', () => {
    const one = presentRun([think('first', 900)], {});
    const two = presentRun([think('first', 900), think('second', 900)], {});
    expect(two.steps[0]!.key).toBe(one.steps[0]!.key);
  });

  it('a tool between two thoughts still separates them', () => {
    const run = presentRun(
      [think('before', 12_000), tool('a'), think('after', 12_000)],
      calls(call('a', 'read_file', { path: 'a.ts' }))
    );
    expect(run.steps.map((s) => s.kind)).toEqual(['thinking', 'tool', 'thinking']);
  });
});
