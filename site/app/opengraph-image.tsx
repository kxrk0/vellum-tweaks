import { ImageResponse } from 'next/og';

export const alt = 'Vellum Code — an agent that shows its work';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/**
 * The card a link to this site unfurls into.
 *
 * There was none, so every share — X, Discord, Slack — rendered a bare URL.
 * Drawn here rather than committed as a PNG: the card carries the product's
 * name and tagline, and a binary asset is the one place that text cannot be
 * corrected without a design tool.
 *
 * The dust is the hero's particle field, sampled down to what a static frame
 * can carry. It is seeded, so the card is byte-identical between builds and a
 * rebuild does not churn the crawler's cache.
 */

/** Mulberry32 — a seeded PRNG in four lines, so the field never moves. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INK = '#0F0F0F';
const PAPER = '#E9E7E3';
const QUIET = '#8A8A88';

export default function Image() {
  const rand = seeded(0x5645_4c4c);
  const stars = Array.from({ length: 190 }, () => ({
    left: rand() * 100,
    top: rand() * 100,
    size: 1 + rand() * 2.2,
    opacity: 0.08 + rand() * 0.3,
  }));

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          background: INK,
          position: 'relative',
        }}
      >
        {stars.map((s, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${s.left}%`,
              top: `${s.top}%`,
              width: s.size,
              height: s.size,
              borderRadius: s.size,
              background: PAPER,
              opacity: s.opacity,
            }}
          />
        ))}

        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 72,
              height: 72,
              borderRadius: 16,
              background: PAPER,
            }}
          >
            <svg width="42" height="42" viewBox="0 0 32 32">
              <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" fill={INK} />
            </svg>
          </div>
          <div style={{ display: 'flex', fontSize: 40, color: PAPER, letterSpacing: -1 }}>
            Vellum Code
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div
            style={{
              display: 'flex',
              fontSize: 76,
              lineHeight: 1.05,
              color: PAPER,
              letterSpacing: -2.5,
              maxWidth: 900,
            }}
          >
            An agent that shows its work.
          </div>
          <div style={{ display: 'flex', fontSize: 30, color: QUIET, maxWidth: 860 }}>
            A desktop app for agentic coding. Bring your own keys — your code stays on your machine.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 28, fontSize: 24, color: QUIET }}>
          <div style={{ display: 'flex' }}>vellumcode.com</div>
          <div style={{ display: 'flex' }}>MIT licensed</div>
          <div style={{ display: 'flex' }}>MCP-native</div>
        </div>
      </div>
    ),
    size
  );
}
