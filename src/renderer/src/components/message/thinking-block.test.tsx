import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { ThinkingBlock } from './AssistantBody';

/**
 * Reasoning renders as the reference the user matched it to (2026-09-14): a
 * label with a chevron beside it, and under it a bounded panel the thought
 * scrolls inside — no icon, no row chrome, no card.
 */

afterEach(cleanup);

const LONG = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} of the deliberation.`).join(
  '\n\n'
);

describe('ThinkingBlock', () => {
  it('leads with the brain mark, then the label, then the chevron', () => {
    const { container } = render(
      <ThinkingBlock text="thinking" streaming={false} startedAt={1000} endedAt={7000} />
    );
    const head = container.querySelector('.vlm-think-head')!;
    expect(head).not.toBeNull();
    // Reasoning is the one row in the transcript that had no mark at all.
    expect(head.querySelector('.vlm-think-icon')).not.toBeNull();
    expect(head.querySelector('.vlm-think-chev')).not.toBeNull();
    expect(head.textContent).toContain('6s');
  });

  it('puts the thought in a scrolling panel', () => {
    const { container } = render(<ThinkingBlock text={LONG} streaming={false} />);
    expect(container.querySelector('.vlm-think-panel')).not.toBeNull();
    expect(container.querySelector('.vlm-think-body')).not.toBeNull();
  });

  it('opens itself while the thought is arriving, and the header closes it', () => {
    const { container } = render(<ThinkingBlock text="mid" streaming />);
    const collapse = container.querySelector('.vlm-think-collapse')!;
    expect(collapse.className).toContain('is-open');
    fireEvent.click(container.querySelector('.vlm-think-head')!);
    expect(container.querySelector('.vlm-think-collapse')!.className).not.toContain('is-open');
  });

  it('fades the foot only when something is actually below it', () => {
    // jsdom reports zero for every layout box, so nothing is ever below the
    // fold here — which is the case the fade must stay OFF for.
    const { container } = render(<ThinkingBlock text={LONG} streaming={false} />);
    expect(container.querySelector('.vlm-think-panel')!.className).not.toContain('has-more');
  });

  it('mounts only the tail while the thought is still arriving', () => {
    // The panel is pinned to the bottom mid-stream, so everything above the
    // fold is laid out and never seen — thousands of words through layout on
    // every chunk (user report 2026-09-14: the app goes heavy when reasoning
    // starts). The whole thought is there the moment it settles.
    const long = 'x'.repeat(9000) + 'THE-TAIL';
    const streaming = render(<ThinkingBlock text={long} streaming />);
    const shown = streaming.container.querySelector('.vlm-think-raw')!.textContent!;
    expect(shown).toContain('THE-TAIL');
    expect(shown.length).toBeLessThan(3200);
    cleanup();
    const settled = render(<ThinkingBlock text={long} streaming={false} />);
    expect(settled.container.querySelector('.vlm-think-prose')!.textContent!.length).toBeGreaterThan(
      8000
    );
  });

  it('renders the raw text while streaming and markdown once it settles', () => {
    const streaming = render(<ThinkingBlock text={'# not a heading yet'} streaming />);
    expect(streaming.container.querySelector('.vlm-think-raw')).not.toBeNull();
    cleanup();
    const settled = render(<ThinkingBlock text={'# a heading'} streaming={false} />);
    expect(settled.container.querySelector('.vlm-think-raw')).toBeNull();
    expect(settled.container.querySelector('.vlm-think-prose')!.textContent).toContain('a heading');
  });
});
