import type { EmbeddingProvider } from './types';

/**
 * A keyless embedder that runs in-process.
 *
 * `search_code` is "our own tool", and it kept asking for somebody else's
 * key: an embedding is a model call, and the only providers wired were
 * OpenAI (never configured here) and Ollama Cloud — which, probed with a
 * valid key on 2026-09-02, answers 401 on `/api/embed` for every embedding
 * model while `/v1/models` answers 200. There was no path that worked
 * without paying somebody.
 *
 * This one needs nobody. It is lexical, not semantic: identifiers are split
 * on case and punctuation, unigrams and adjacent bigrams are hashed into a
 * fixed-width vector with a sign bit, and the vector is L2-normalised so the
 * store's cosine similarity ranks by shared vocabulary. `verifySession`
 * matches "verify session", "session verification" lands near it, and a
 * query in plain words finds the identifiers that spell them — which is the
 * case `search_files` cannot cover, since a regex has to guess the spelling.
 * A real semantic model, when one is configured, is better; this is the floor
 * that is always there.
 */

const DIMENSIONS = 1024;
const BIGRAM_WEIGHT = 0.5;

/** FNV-1a, 32-bit. Fast, and good enough spread for a hashing trick. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

export function hashEmbed(text: string): Float32Array {
  const v = new Float32Array(DIMENSIONS);
  const tokens = tokenize(text);
  const add = (term: string, weight: number): void => {
    const h = fnv1a(term);
    const idx = h % DIMENSIONS;
    const sign = (h >>> 16) & 1 ? 1 : -1;
    v[idx]! += sign * weight;
  };
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [t, n] of counts) add(t, Math.log1p(n));
  for (let i = 0; i + 1 < tokens.length; i++) add(`${tokens[i]}_${tokens[i + 1]}`, BIGRAM_WEIGHT);
  let norm = 0;
  for (let i = 0; i < DIMENSIONS; i++) norm += v[i]! * v[i]!;
  if (norm > 0) {
    const inv = 1 / Math.sqrt(norm);
    for (let i = 0; i < DIMENSIONS; i++) v[i]! *= inv;
  }
  return v;
}

export class LocalHashEmbedder implements EmbeddingProvider {
  readonly id = 'local';
  readonly displayName = 'Local (keyless)';
  readonly modelId = 'local-hash-v1';
  readonly dimensions = DIMENSIONS;
  readonly batchSize = 256;

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map(hashEmbed);
  }
}
