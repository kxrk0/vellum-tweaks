import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PROVIDER_ENV_VARS, envVarFor } from './provider-env';
import { stripComments } from './strip-comments';

/**
 * Three surfaces answered "is this provider's key set" and all three were
 * wrong about the same provider.
 *
 * `cli/bridge/provider-catalog.ts` had already diagnosed it, in its own words:
 * "this is the ONE place the mapping lives, because four hand-copied versions
 * of it is how Ollama came to be treated as keyless in three of them". The
 * single source was created and three of its four callers were left on the
 * copies:
 *
 *   /env        six names, no OLLAMA_API_KEY
 *   /api-keys   six providers, no ollama row at all
 *   /api-keys   (desktop) ollama listed as "(local — no key)"
 *
 * `providers/ollama.ts` is Ollama CLOUD — `https://ollama.com/v1`, Bearer key
 * from ollama.com/settings/keys — and it is where this install's measured
 * traffic actually goes.
 */

const SRC = path.resolve(__dirname, '..');
const read = (rel: string): string =>
  stripComments(fs.readFileSync(path.join(SRC, ...rel.split('/')), 'utf8'));

describe('the provider env-var map', () => {
  it('covers every provider, including the cloud one that looks local', () => {
    // `Record<ProviderId, string>` makes the compiler hold the coverage; this
    // holds the VALUES, which it cannot.
    expect(PROVIDER_ENV_VARS.ollama).toBe('OLLAMA_API_KEY');
    expect(PROVIDER_ENV_VARS.google).toBe('GEMINI_API_KEY');
    expect(Object.values(PROVIDER_ENV_VARS).every((v) => /^[A-Z][A-Z0-9_]*$/.test(v))).toBe(true);
  });

  it('gives each provider its own variable', () => {
    const names = Object.values(PROVIDER_ENV_VARS);
    expect(new Set(names).size).toBe(names.length);
  });

  it('answers for one provider without the caller handling a miss', () => {
    expect(envVarFor('ollama')).toBe('OLLAMA_API_KEY');
  });
});

describe('every surface that names a provider key reads the map', () => {
  const SURFACES = [
    'cli/bridge/cli-slash-commands.ts',
    'cli/bridge/provider-catalog.ts',
    'renderer/src/lib/slash-commands.ts',
  ];

  it('and none of them keeps its own list of variable names', () => {
    for (const rel of SURFACES) {
      const src = read(rel);
      expect(src, `${rel} does not read the map`).toMatch(/PROVIDER_ENV_VARS|envVarFor/);
      // A hand-written list is two or more literal key names in one file.
      const literals = [...src.matchAll(/'([A-Z][A-Z0-9_]*_API_KEY)'/g)].map((m) => m[1]!);
      expect(literals, `${rel} still hand-lists key names`).toEqual([]);
    }
  });

  it("stops calling Ollama keyless, because it is Ollama Cloud", () => {
    const desktop = read('renderer/src/lib/slash-commands.ts');
    expect(desktop).not.toMatch(/local\s*[—-]\s*no key/i);
  });
});
