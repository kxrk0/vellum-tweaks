import { describe, it, expect } from 'vitest';
import { LocalHashEmbedder, hashEmbed, tokenize } from './local';

const cos = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

describe('LocalHashEmbedder', () => {
  it('splits identifiers the way a reader does', () => {
    expect(tokenize('verifySession(userId)')).toEqual(['verify', 'session', 'user', 'id']);
    expect(tokenize('HTTPServer_start')).toEqual(['http', 'server', 'start']);
  });

  it('is deterministic and unit-length', () => {
    const a = hashEmbed('read the config file');
    const b = hashEmbed('read the config file');
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(cos(a, a)).toBeCloseTo(1, 5);
  });

  it('ranks shared vocabulary above unrelated text — the case a regex cannot guess', () => {
    const doc = hashEmbed('export function verifySession(token: string) { return decodeJwt(token) }');
    const near = hashEmbed('where is the session verified');
    const far = hashEmbed('render the sidebar rows with a left edge');
    expect(cos(doc, near)).toBeGreaterThan(cos(doc, far));
    expect(cos(doc, near)).toBeGreaterThan(0.05);
  });

  it('needs nothing from anybody', async () => {
    const e = new LocalHashEmbedder();
    const out = await e.embed(['a b', 'c d']);
    expect(out).toHaveLength(2);
    expect(out[0]!.length).toBe(e.dimensions);
  });
});
