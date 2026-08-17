import { describe, it, expect } from 'vitest';
import { StreamTiming, looksBuffered, describeShape } from './stream-timing';

/** A clock that advances only when the test says so. */
function clock(start: number): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

describe('StreamTiming', () => {
  it('says nothing about a tool-only iteration', () => {
    expect(new StreamTiming(1000).shape()).toBeNull();
  });

  it('measures time-to-first-token separately from the span', () => {
    const c = clock(1000);
    const t = new StreamTiming(1000, c.now);
    c.advance(4000); // prompt evaluation — no output yet
    t.text(10);
    c.advance(200);
    t.text(10);
    const s = t.shape()!;
    expect(s.ttftMs).toBe(4000);
    expect(s.spanMs).toBe(200);
    expect(s.chunks).toBe(2);
    expect(s.chars).toBe(20);
  });

  it('reports the longest silence between chunks, not the first wait', () => {
    const c = clock(0);
    const t = new StreamTiming(0, c.now);
    c.advance(9000);
    t.text(5);
    c.advance(50);
    t.text(5);
    c.advance(3000);
    t.text(5);
    // The 9s before the first token is ttft, not a gap.
    expect(t.shape()!.longestGapMs).toBe(3000);
  });
});

describe('looksBuffered', () => {
  it('flags a substantial answer delivered in one piece', () => {
    const c = clock(0);
    const t = new StreamTiming(0, c.now);
    c.advance(8000);
    t.text(900);
    expect(looksBuffered(t.shape()!)).toBe(true);
  });

  it('does not flag a genuinely short answer', () => {
    const t = new StreamTiming(0, clock(0).now);
    t.text(6); // "Done."
    expect(looksBuffered(t.shape()!)).toBe(false);
  });

  it('does not flag a long answer that arrived in many pieces', () => {
    const c = clock(0);
    const t = new StreamTiming(0, c.now);
    for (let i = 0; i < 40; i++) {
      c.advance(25);
      t.text(30);
    }
    expect(looksBuffered(t.shape()!)).toBe(false);
  });
});

describe('describeShape', () => {
  it('renders a rate the log reader can compare across turns', () => {
    const c = clock(0);
    const t = new StreamTiming(0, c.now);
    t.text(100);
    c.advance(1000);
    t.text(100);
    expect(describeShape(t.shape()!)).toContain('rate=200c/s');
  });

  it('reports a zero rate rather than dividing by zero', () => {
    const t = new StreamTiming(0, clock(0).now);
    t.text(500);
    expect(describeShape(t.shape()!)).toContain('rate=0c/s');
  });
});
