import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { planConfigSet, PREF_KEYS } from './prefs-schema';

/**
 * `vellum config set` wrote whatever it was handed and said it had worked.
 *
 * Driven live 2026-09-22, three ways of being told yes and getting nothing:
 *
 *   vellum config set anthropic1Mcontext true  -> set anthropic1Mcontext → true
 *   vellum config set zzzNotASetting 42        -> set zzzNotASetting → 42
 *   vellum config set bell no                  -> set bell → no
 *   vellum config set theme dark               -> set theme → dark
 *
 *   prefs.json: { "anthropic1Mcontext": true, "zzzNotASetting": "42",
 *                 "bell": "no", "theme": "dark" }
 *
 * The first is one wrong capital in a real setting, so the user believes they
 * opted into Anthropic's 1M context and did not. The third is worse than
 * ignored: `bell` is read as a boolean and `"no"` is TRUTHY, so turning the
 * bell off turns it on. The fourth names a theme that is not one of the three
 * this product has, and the theme silently stays default.
 *
 * The whole of the old implementation:
 *
 *   patch[key] = value === 'true' ? true : value === 'false' ? false : value;
 *   writePrefs(patch as never);
 *
 * — the `as never` is what silenced the compiler about the key. The comment on
 * `anthropic1MContext` in the `Prefs` interface had already recorded the gap
 * ("`config set` validates no keys, so this was already writable") without
 * closing it.
 */

describe('planConfigSet — the key', () => {
  it('refuses a key nothing reads, and names the ones that are read', () => {
    const out = planConfigSet('zzzNotASetting', '42');
    expect(out.kind).toBe('error');
    for (const k of PREF_KEYS) {
      expect(out.kind === 'error' && out.message, k).toContain(k);
    }
  });

  it('suggests the near miss, which is the case that actually happens', () => {
    const out = planConfigSet('anthropic1Mcontext', 'true');
    expect(out.kind).toBe('error');
    // The SUGGESTION, not the name: the refusal also lists every setting,
    // so `toContain('anthropic1MContext')` passes with no suggestion at
    // all — a sweep proved it by deleting the line.
    expect(out.kind === 'error' && out.message).toContain(
      'Did you mean `anthropic1MContext`?'
    );
  });

  it('accepts every key the product really reads', () => {
    const sample: Record<string, string> = {
      theme: 'charcoal',
      bell: 'true',
      verboseErrors: 'true',
      allowSecrets: 'false',
      failoverProvider: 'ollama',
      failoverModel: 'gpt-oss:120b',
      anthropic1MContext: 'true',
      reasoningEffort: 'low',
    };
    for (const k of PREF_KEYS) {
      expect(planConfigSet(k, sample[k] ?? 'true').kind, k).toBe('patch');
    }
  });
});

describe('planConfigSet — the value', () => {
  it('writes a real boolean, not the word', () => {
    expect(planConfigSet('bell', 'true')).toEqual({ kind: 'patch', patch: { bell: true } });
    expect(planConfigSet('bell', 'false')).toEqual({ kind: 'patch', patch: { bell: false } });
  });

  it('takes the other ways a person says yes and no', () => {
    // `bell no` is what a user types, and it used to be stored as the string
    // "no" — truthy, so the bell stayed on.
    for (const off of ['no', 'off', '0']) {
      expect(planConfigSet('bell', off), off).toEqual({ kind: 'patch', patch: { bell: false } });
    }
    for (const on of ['yes', 'on', '1']) {
      expect(planConfigSet('bell', on), on).toEqual({ kind: 'patch', patch: { bell: true } });
    }
  });

  it('refuses a boolean it cannot read rather than storing a truthy string', () => {
    const out = planConfigSet('bell', 'maybe');
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toMatch(/true|false/);
  });

  it('holds theme to the themes that exist', () => {
    expect(planConfigSet('theme', 'charcoal')).toEqual({
      kind: 'patch',
      patch: { theme: 'charcoal' },
    });
    const out = planConfigSet('theme', 'dark');
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toContain('charcoal');
  });

  it('holds failoverProvider to a provider that exists', () => {
    expect(planConfigSet('failoverProvider', 'ollama').kind).toBe('patch');
    const out = planConfigSet('failoverProvider', 'ollamaa');
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toContain('ollama');
  });

  it('takes any non-empty model id, since the catalogue is not ours to police', () => {
    expect(planConfigSet('failoverModel', 'gpt-oss:120b')).toEqual({
      kind: 'patch',
      patch: { failoverModel: 'gpt-oss:120b' },
    });
    expect(planConfigSet('failoverModel', '   ').kind).toBe('error');
  });
});

describe('the command asks the schema', () => {
  const src = stripComments(
    fs.readFileSync(path.resolve(__dirname, '..', 'sub-commands', 'config.ts'), 'utf8')
  );

  it('routes `set` through planConfigSet', () => {
    expect(src).toMatch(/planConfigSet\(/);
  });

  it('no longer casts the patch past the compiler', () => {
    // `writePrefs(patch as never)` is what let an unknown key through.
    expect(src).not.toMatch(/as never/);
  });
});

describe('reasoningEffort', () => {
  it('takes a level, clears on default, and refuses anything else by name', () => {
    expect(planConfigSet('reasoningEffort', 'medium')).toEqual({ kind: 'patch', patch: { reasoningEffort: 'medium' } });
    expect(planConfigSet('reasoningEffort', 'default')).toEqual({ kind: 'patch', patch: { reasoningEffort: undefined } });
    const bad = planConfigSet('reasoningEffort', 'max');
    expect(bad.kind).toBe('error');
    expect(bad.kind === 'error' && bad.message).toMatch(/No effort called "max"/);
  });
});
