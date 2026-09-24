import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { useChat, type Turn, type ToolCallView } from '@/stores/chat';
import { ChatTimeline } from '../ChatTimeline';
import { disclosureControlIn } from './auto-scroll';

/**
 * A fold the reader opens stays under the pointer.
 *
 * At the live edge the pin followed every frame of a fold's animation back to
 * the bottom, so the row that was clicked slid up the screen by the height of
 * what it revealed — 255px for a nine-step run, measured on the bench (user
 * report 2026-09-24). Opening a fold now lets go of the bottom first; jsdom
 * has no layout to watch the row not move, so the test watches the pin: once
 * it is released the "jump to the bottom" pill is on screen.
 */

const call = (id: string, path: string): ToolCallView =>
  ({
    id,
    name: 'read_file',
    partialJson: JSON.stringify({ path }),
    finalInput: { path },
    status: 'success',
    result: '120 lines',
    createdAt: 1_000,
  }) as ToolCallView;

function conversation(): { turns: Turn[]; toolCalls: Record<string, ToolCallView> } {
  const toolCalls: Record<string, ToolCallView> = {
    r1: call('r1', 'src/a.ts'),
    r2: call('r2', 'src/b.ts'),
    r3: call('r3', 'src/c.ts'),
  };
  const turns: Turn[] = [
    { kind: 'user', turn: { id: 'u1', text: 'Where is the read budget decided?', ts: 0 } },
    {
      kind: 'assistant',
      turn: {
        id: 'a1',
        thinking: '',
        text: '',
        toolCallIds: ['r1', 'r2', 'r3'],
        body: [
          { kind: 'tools', ids: ['r1', 'r2', 'r3'] },
          { kind: 'text', text: 'In `tools/file-ops.ts`.' },
        ],
        streaming: false,
        startedAt: 1_000,
        endedAt: 9_000,
      },
    },
  ];
  return { turns, toolCalls };
}

// jsdom has no layout and ships no ResizeObserver; the timeline and the
// virtualizer both construct one. Nothing here needs it to fire. The
// virtualizer sizes its window from `offsetHeight`, which jsdom answers with
// 0 — and a zero-height window renders no turn at all — so the scroller gets
// a height for the length of each test.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
afterEach(() => {
  if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
});

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  cleanup();
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = NoopResizeObserver;
  (window as unknown as { api: Record<string, unknown> }).api = {
    diff: { onRequest: () => () => {}, onResolved: () => () => {} },
    memory: { onSuggestion: () => () => {} },
    lsp: { onDiagnostics: () => () => {} },
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
  useChat.setState({ ...conversation(), busy: false } as never);
});

describe('opening a fold in the timeline', () => {
  it('lets go of the bottom, so the row does not follow the pin', () => {
    const { container } = render(<ChatTimeline />);
    expect(container.querySelector('.vlm-jump-pill')).toBeNull();

    const fold = container.querySelector('.vlm-turn-head--fold');
    expect(fold).not.toBeNull();
    fireEvent.click(fold!);

    expect(container.querySelector('.vlm-jump-pill')).not.toBeNull();
  });

  it('keeps the pin for a click that is not a disclosure', () => {
    const { container } = render(<ChatTimeline />);
    fireEvent.click(container.querySelector('.prose-vellum, p') ?? container.firstElementChild!);
    expect(container.querySelector('.vlm-jump-pill')).toBeNull();
  });
});

describe('disclosureControlIn', () => {
  it('names the fold a click inside it landed on', () => {
    const root = document.createElement('div');
    root.innerHTML = '<button aria-expanded="false"><span class="label">Read 3 files</span></button>';
    expect(disclosureControlIn(root.querySelector('.label'), root)).toBe(root.firstElementChild);
  });

  it('ignores a disclosure outside the timeline', () => {
    const outer = document.createElement('div');
    outer.setAttribute('aria-expanded', 'true');
    const timeline = document.createElement('div');
    const text = document.createElement('p');
    timeline.appendChild(text);
    outer.appendChild(timeline);
    expect(disclosureControlIn(text, timeline)).toBeNull();
  });

  it('ignores a target that is not an element', () => {
    expect(disclosureControlIn(null, document.createElement('div'))).toBeNull();
  });
});
