import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { Profiler } from 'react';
import { useChat, type ToolCallView } from '@/stores/chat';

/**
 * What a streamed chunk costs a long run.
 *
 * A model that calls tools in parallel writes into several rows at once, and a
 * long turn keeps every row it has made. Three measurements: the frame after a
 * chunk lands in one call, the frame after four land at once, and the frame
 * after the turn's PROSE moves above a run that has not changed at all. The
 * last used to cost as much as the first (user report 2026-09-14: "tool
 * rawları işlendikçe kasmaya başlıyor").
 *
 * Row renders are counted by spying on `describeToolEvent`, which a row calls
 * exactly once per render — no instrumentation in the component itself.
 */

let rowRenders = 0;

vi.mock('@/lib/tool-wording', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/tool-wording')>();
  return {
    ...actual,
    describeToolEvent: (...args: Parameters<typeof actual.describeToolEvent>) => {
      rowRenders++;
      return actual.describeToolEvent(...args);
    },
  };
});

const { ExploreGroup } = await import('./ExploreGroup');

const call = (id: string, name: string, input: Record<string, unknown>): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input }) as ToolCallView;

const STEPS = 120;
const ids = Array.from({ length: STEPS }, (_, i) => `t${i}`);

const world = (): Record<string, ToolCallView> => {
  const out: Record<string, ToolCallView> = {};
  ids.forEach((id, i) => {
    out[id] =
      i % 3 === 0
        ? call(id, 'read_file', { path: `src/file-${i}.ts` })
        : i % 3 === 1
          ? call(id, 'execute_command', { command: `npm run task-${i}` })
          : call(id, 'write_to_file', { path: `src/out-${i}.ts`, content: 'a\nb\nc' });
  });
  return out;
};

const members = () => ids.map((id) => ({ kind: 'tool' as const, id }));

beforeEach(() => {
  cleanup();
  rowRenders = 0;
  useChat.setState({ toolCalls: world() });
});

/** Push `n` bytes of argument JSON into each of `targets`, as one frame would. */
const chunk = (targets: readonly string[], n: number): void => {
  act(() => {
    useChat.setState((s) => {
      const next = { ...s.toolCalls };
      for (const id of targets) next[id] = { ...next[id]!, partialJson: 'x'.repeat(n) };
      return { toolCalls: next };
    });
  });
};

describe('a long run under a live stream', () => {
  it('a chunk costs the row it landed in', () => {
    let commits = 0;
    let reactMs = 0;
    render(
      <Profiler id="run" onRender={(_i, _p, actual) => { commits++; reactMs += actual; }}>
        <ExploreGroup members={members()} growing />
      </Profiler>
    );
    for (let i = 1; i <= 5; i++) chunk(['t7'], i); // warm
    commits = 0;
    reactMs = 0;
    rowRenders = 0;

    const FRAMES = 40;
    const t = performance.now();
    for (let i = 0; i < FRAMES; i++) chunk(['t7'], 10 + i);
    const per = (performance.now() - t) / FRAMES;

    // eslint-disable-next-line no-console
    console.log(
      `[bench] ${STEPS} steps · one chunk -> ${per.toFixed(2)} ms/frame ` +
        `(react ${(reactMs / FRAMES).toFixed(2)} ms, ${(rowRenders / FRAMES).toFixed(1)} rows/frame, ${commits} commits)`
    );
    expect(rowRenders).toBe(FRAMES);
  });

  it('parallel calls cost one row each, not the run', () => {
    const targets = ['t3', 't17', 't48', 't91'];
    render(<ExploreGroup members={members()} growing />);
    for (let i = 1; i <= 5; i++) chunk(targets, i); // warm
    rowRenders = 0;

    const FRAMES = 20;
    const t = performance.now();
    for (let i = 0; i < FRAMES; i++) chunk(targets, 10 + i);
    const per = (performance.now() - t) / FRAMES;

    // eslint-disable-next-line no-console
    console.log(
      `[bench] ${targets.length} parallel calls -> ${per.toFixed(2)} ms/frame, ` +
        `${(rowRenders / FRAMES).toFixed(1)} rows/frame`
    );
    expect(rowRenders).toBe(FRAMES * targets.length);
  });

  it('a thought streaming INSIDE the run', () => {
    // The live run carries the thinking block the model is writing, so its
    // members change on every chunk of reasoning — the one case where the run
    // itself must re-render while the model works.
    const base = members();
    const withThought = (text: string) => [
      ...base,
      { kind: 'thinking' as const, text, startedAt: 1000 },
    ];
    const { rerender } = render(<ExploreGroup members={withThought('t')} growing />);
    rowRenders = 0;

    const FRAMES = 40;
    const t = performance.now();
    for (let i = 0; i < FRAMES; i++) {
      rerender(<ExploreGroup members={withThought('t'.repeat(i + 2))} growing />);
    }
    const per = (performance.now() - t) / FRAMES;

    // eslint-disable-next-line no-console
    console.log(`[bench] thought chunk inside a ${STEPS}-step run -> ${per.toFixed(2)} ms/frame, ${rowRenders} row renders`);
    expect(rowRenders).toBe(0);
  });

  it('pays nothing for the turn’s text streaming above it', () => {
    // The turn re-renders on every text delta and hands down a fresh members
    // array of fresh literals — exactly what `segmentBody` returns. The run's
    // steps have not moved, so nothing under it should render.
    const { rerender } = render(<ExploreGroup members={members()} growing />);
    rowRenders = 0;

    const FRAMES = 40;
    const t = performance.now();
    for (let i = 0; i < FRAMES; i++) rerender(<ExploreGroup members={members()} growing />);
    const per = (performance.now() - t) / FRAMES;

    // eslint-disable-next-line no-console
    console.log(`[bench] text delta above a ${STEPS}-step run -> ${per.toFixed(2)} ms/frame, ${rowRenders} row renders`);
    expect(rowRenders).toBe(0);
  });
});
