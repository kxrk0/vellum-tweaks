import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { planKeyName, namedSecretsIn, isProviderName } from './key-names';

/**
 * `vellum keys` said things that were not true.
 *
 * Driven live 2026-09-22:
 *
 *   vellum keys set anthropc sk-ant-fake-0000 -> saved key for anthropc
 *   vellum keys unset anthropc                -> removed key for anthropc
 *   vellum keys unset groq                    -> removed key for groq
 *
 * The first stored a CREDENTIAL under a name nothing reads — one letter off a
 * real provider — while `keys list` went on showing `anthropic ·` unset. The
 * user believes their key is configured; every turn then fails for want of
 * one, and the secret sits on disk forever under the typo.
 *
 * The other two are worse in kind: nothing was removed either time. `groq`
 * had no key at all and `anthropc` had just been written. `deleteSecret`
 * early-returns when the name is not in the pool and returns `void`, so the
 * caller printed a removal it had no way to know about. "I deleted my key" is
 * not a sentence to get wrong.
 *
 * `saveSecret(provider as ProviderId, value)` is the same cast that let an
 * unknown key through `config set`, one command over.
 *
 * A hard allowlist would be the wrong fix and the repo says why: MCP configs
 * reference `${secret:NAME}` with arbitrary names, `web_search` reads
 * `getKey('tavily')` and an embedder reads `voyage:api-key`. So an unrelated
 * name is legitimate and passes; what is refused is a NEAR MISS of a provider,
 * which is never a deliberate choice.
 */

const PROVIDERS = ['anthropic', 'openai', 'google', 'openrouter', 'groq', 'deepseek', 'ollama'];

describe('planKeyName', () => {
  it('takes every provider by its own name', () => {
    for (const p of PROVIDERS) expect(planKeyName(p).kind, p).toBe('ok');
  });

  it('refuses a name one letter off a provider, and says which', () => {
    const out = planKeyName('anthropc');
    expect(out.kind).toBe('error');
    // The SUGGESTION, not the name: the refusal also lists every provider, so
    // `toContain('anthropic')` passes with no suggestion at all — the third
    // time a sweep has caught this exact shape today.
    expect(out.kind === 'error' && out.message).toContain('Did you mean `anthropic`?');
  });

  it('refuses the other near misses a hand types', () => {
    for (const typo of ['opanai', 'openrouterr', 'deepseeek', 'ollam']) {
      expect(planKeyName(typo).kind, typo).toBe('error');
    }
  });

  it('takes a named secret the product really reads', () => {
    // A hard allowlist would remove a working feature: these are read by
    // literal, and MCP configs name arbitrary secrets besides.
    expect(planKeyName('tavily').kind).toBe('ok');
    expect(planKeyName('voyage:api-key').kind).toBe('ok');
  });

  it('takes an arbitrary name, which an MCP server may reference', () => {
    expect(planKeyName('github-token').kind).toBe('ok');
    expect(planKeyName('my-internal-service').kind).toBe('ok');
  });

  it('refuses an empty name rather than writing under one', () => {
    expect(planKeyName('   ').kind).toBe('error');
  });

  it('trims, since a shell quote leaves spaces behind', () => {
    const out = planKeyName('  tavily  ');
    expect(out.kind === 'ok' && out.name).toBe('tavily');
  });
});

describe('isProviderName', () => {
  it('is true for a provider and false for a named secret', () => {
    expect(isProviderName('ollama')).toBe(true);
    expect(isProviderName('tavily')).toBe(false);
    expect(isProviderName('anthropc')).toBe(false);
  });
});

describe('namedSecretsIn', () => {
  it('names what is stored that is not a provider, so a stray key is visible', () => {
    // `keys list` walks the provider map only, which is exactly why a key
    // saved under a typo could not be seen.
    expect(
      namedSecretsIn({ ollama: 'x', anthropc: 'y', tavily: 'z' }, PROVIDERS).sort()
    ).toEqual(['anthropc', 'tavily']);
  });

  it('answers nothing when the pool holds only providers', () => {
    expect(namedSecretsIn({ ollama: 'x', deepseek: 'y' }, PROVIDERS)).toEqual([]);
  });
});

describe('the command tells the truth about what it did', () => {
  const keys = stripComments(
    fs.readFileSync(path.resolve(__dirname, '..', 'sub-commands', 'keys.ts'), 'utf8')
  );
  const store = stripComments(fs.readFileSync(path.join(__dirname, 'secret-store.ts'), 'utf8'));

  it('asks the name rule before writing a credential', () => {
    expect(keys).toMatch(/planKeyName\(/);
  });

  it('no longer casts an unchecked name past the compiler', () => {
    expect(keys).not.toMatch(/as ProviderId/);
  });

  it('lists what is stored that the provider table cannot show', () => {
    // `listKeyStatus` walks the provider map, so a key saved under a typo
    // was invisible — the user saw the real provider still unset and
    // nothing to explain it.
    expect(keys).toMatch(/listNamedSecrets\(\)/);
  });

  it('reads a named secret with the reader that can find one', () => {
    // `readSecret` knows each PROVIDER's env var and answers '' for
    // anything else, so `keys show tavily` reported no key over one that
    // was in the file.
    expect(keys).toMatch(/isProviderName\(/);
    expect(keys).toMatch(/readNamedSecret\(/);
  });

  it('reports a removal only when something was removed', () => {
    // `deleteSecret` knows — it early-returns when the name is absent — and
    // used to answer `void`, so the caller could not.
    expect(store).toMatch(/export function deleteSecret\([^)]*\): boolean/);
    expect(keys).toMatch(/deleteSecret\(/);
  });
});


/**
 * The two halves a source gate cannot see: that the store REPORTS what it did,
 * and that the command believes it.
 *
 * A sweep made `deleteSecret` answer `true` for a name it never had, and made
 * the command print the removal unconditionally, and both survived everything
 * above — the gates checked the signature and the call, not the behaviour.
 *
 * Driven against the real CLI with `USERPROFILE` pointed at a throwaway
 * directory, which is what `os.homedir()` reads on Windows; the user's own
 * `~/.vellum/cli/secrets.json` is never touched.
 */
describe('keys unset, against a throwaway home', () => {
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  const BIN = path.join(ROOT, 'bin', 'vellum-cli.mjs');

  function run(home: string, args: string[]): { status: number; out: string } {
    const r = spawnSync(process.execPath, [BIN, ...args], {
      encoding: 'utf8',
      env: { ...process.env, USERPROFILE: home, HOME: home },
    });
    return { status: r.status ?? -1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  }

  let home = '';
  beforeAll(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-keys-'));
  });
  afterAll(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('removes a key that is there, and says so once', () => {
    expect(run(home, ['keys', 'set', 'tavily', 'tvly-probe-1234']).status).toBe(0);
    const first = run(home, ['keys', 'unset', 'tavily']);
    expect(first.status).toBe(0);
    expect(first.out).toContain('removed key for tavily');
  });

  it('refuses to claim a removal the second time', () => {
    // It used to print `removed key for tavily` again, over nothing.
    const second = run(home, ['keys', 'unset', 'tavily']);
    expect(second.status).toBe(1);
    expect(second.out).toContain('no key stored for tavily');
  });

  it('says nothing was removed for a provider that never had a key', () => {
    const out = run(home, ['keys', 'unset', 'groq']);
    expect(out.status).toBe(1);
    expect(out.out).toContain('no key stored for groq');
  });
});
