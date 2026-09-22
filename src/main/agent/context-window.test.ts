import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { contextWindowFor } from './context-window';

/**
 * The CLI told every user it had a 1M context, on every launch, for every
 * model — and could not opt into one at all.
 *
 * `'(1M context)'` was a hard-coded literal beside the version on
 * `WelcomeBox`, printed whether the session was running Claude, `gpt-oss:120b`
 * or nothing at all. Meanwhile `AgentDeps.anthropic1M` is set by
 * `ipc/chat.ts` and by nothing in `src/cli`, so on that host:
 *
 *   - `StreamRequest.beta1M` is false, the `context-1m-2025-08-07` header is
 *     never sent, and the API caps the request at 200k whatever the card says;
 *   - `getContextWindow()` falls to the model's catalogue number, so the
 *     auto-compactor fires at 75% of 200k — which `getContextWindow`'s own
 *     comment calls compacting "~5× too early".
 *
 * Both halves are the same defect: a number stated where nobody computed one.
 * The decision is one fold now, so the card and the compactor cannot disagree
 * — the card prints what the session actually has.
 */

describe('contextWindowFor', () => {
  const claude = [
    { id: 'claude-sonnet-4-5-20250929', contextWindow: 200_000 },
    { id: 'claude-3-5-haiku-20241022', contextWindow: 200_000 },
  ];
  const oss = [{ id: 'gpt-oss:120b', contextWindow: 131_072 }];

  it('takes the model catalogue by default', () => {
    expect(contextWindowFor('anthropic', 'claude-sonnet-4-5-20250929', claude, false)).toBe(200_000);
    expect(contextWindowFor('ollama', 'gpt-oss:120b', oss, false)).toBe(131_072);
  });

  it('scales to 1M only when the user opted in AND the model supports it', () => {
    expect(contextWindowFor('anthropic', 'claude-sonnet-4-5-20250929', claude, true)).toBe(1_000_000);
    // Opted in, wrong model.
    expect(contextWindowFor('anthropic', 'claude-3-5-haiku-20241022', claude, true)).toBe(200_000);
  });

  it('and never for another provider, whatever the flag says', () => {
    // The literal on the card did exactly this: promised 1M to a session
    // running a 131k open-weights model.
    expect(contextWindowFor('ollama', 'gpt-oss:120b', oss, true)).toBe(131_072);
  });

  it('not even for the same Claude model served by somebody else', () => {
    // OpenRouter carries `anthropic/claude-sonnet-4.5`, so the model gate
    // alone says yes — but the beta header goes to Anthropic's API and
    // nowhere else, so the window there is whatever the catalogue says.
    // Without the provider check the compactor would let a 200k session run
    // to a million and the request would fail outright.
    const routed = [{ id: 'anthropic/claude-sonnet-4.5', contextWindow: 200_000 }];
    expect(contextWindowFor('openrouter', 'anthropic/claude-sonnet-4.5', routed, true)).toBe(
      200_000
    );
  });

  it('falls back to 128k for a model the catalogue does not carry', () => {
    // An id typed by hand, or a catalogue that has moved on. A number is
    // needed either way — the compactor divides by it.
    expect(contextWindowFor('openrouter', 'something/new', [], false)).toBe(128_000);
  });
});

describe('the Agent and the welcome card read the same fold', () => {
  const read = (rel: string) =>
    stripComments(fs.readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8'));

  it('the Agent computes nothing of its own', () => {
    const src = read('main/agent/agent.ts');
    const at = src.indexOf('getContextWindow(): number {');
    expect(at).toBeGreaterThan(-1);
    const body = src.slice(at, src.indexOf('\n  }', at));
    // The ONLY return, not merely a return present: the inlined decision is
    // what the card could not see, and a second one beside the call is the
    // same split coming back.
    expect([...body.matchAll(/\breturn\b/g)]).toHaveLength(1);
    expect(body).toMatch(/return contextWindowFor\(/);
  });

  it('the welcome card states a real window instead of a literal', () => {
    const src = read('cli/repl/WelcomeBox.ts');
    // The clause has to be BUILT from the prop and GUARDED by it. A spelling
    // check ("does it still say 1M") passes on any other invented number,
    // and the defect was a number nobody computed, not that number.
    expect(src).toMatch(/props\.contextWindow\s*\?[\s\S]{0,160}windowLabel\(props\.contextWindow\)/);
    expect(src).not.toMatch(/'\(\s*\d+\s*[MmKk]? context\)'/);
  });

  it('and the REPL reads the opt-in the CLI already lets you write', () => {
    // `vellum config set anthropic1MContext true` writes the boolean today —
    // `config set` validates no keys at all — and nothing read it back.
    const src = read('cli/bridge/agent-bridge.ts');
    expect(src).toMatch(/anthropic1M: \(\) =>[\s\S]{0,120}anthropic1MContext/);
  });

  it('and the pref is declared, so it is not an untyped stray', () => {
    expect(read('cli/bridge/prefs-store.ts')).toMatch(/anthropic1MContext\?: boolean/);
  });
});
