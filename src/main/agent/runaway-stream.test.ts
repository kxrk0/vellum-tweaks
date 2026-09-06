import { describe, it, expect } from 'vitest';
import { RunawayDetector, isLooping } from './runaway-stream';

const PASSAGE =
  'Python3 does not seem to be available. Let me check whether python3 exists first, ' +
  'then try npm http-server instead; Node may be installed, so I will run node -v and see. ';

describe('a stream that repeats itself', () => {
  it('trips once the tail has streamed three times over', () => {
    const d = new RunawayDetector();
    let tripped = false;
    let fed = 0;
    // Deltas the size a provider sends; the passage cycles forever.
    for (let i = 0; i < 400 && !tripped; i++) {
      tripped = d.feed('thinking', PASSAGE.slice(i % 7, (i % 7) + 40) + PASSAGE);
      fed += 1;
    }
    expect(tripped).toBe(true);
    expect(fed).toBeLessThan(60);
  });

  it('leaves long, moving reasoning alone', () => {
    const d = new RunawayDetector();
    let tripped = false;
    for (let i = 0; i < 2_000 && !tripped; i++) {
      tripped = d.feed('thinking', `Step ${i}: the value of x_${i} is ${i * 7919} and the next file is f${i}.ts. `);
    }
    expect(tripped).toBe(false);
  });

  it('keeps the channels apart — a reply quoting its own reasoning is not a loop', () => {
    const d = new RunawayDetector();
    // Together these would be six copies past the scan stride; apart, neither is.
    expect(d.feed('thinking', PASSAGE.repeat(4))).toBe(false);
    expect(d.feed('text', PASSAGE.repeat(4))).toBe(false);
  });

  it('a tail without words is not a needle', () => {
    expect(isLooping('\n'.repeat(5_000))).toBe(false);
  });
});
