import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { modelRefusal, agentBlockMessage } from './model-gate';
import { OrgPolicyLoader } from './policy-loader';

/**
 * The last two policy fields with a predicate and no caller.
 *
 * `isProviderAllowed` and `isModelAllowed` have answered correctly since the
 * loader was written and were called from nowhere in `src`. An org that wrote
 * `allowedProviders: ['anthropic']` got a file that parsed, a lock entry
 * nothing rendered, and a user free to pick any provider they hold a key for.
 *
 * The second half is what made a refusal impossible to say: `ensureAgent`
 * answered `null` for BOTH of its failures and all three call sites printed
 * "No API key configured for <provider>. Open Settings to add one." — so a
 * provider id this build does not know (a `lastProvider` persisted by an older
 * version, a typo in `.vellum/settings.json`) sent the user to add a key for
 * something that does not exist. A policy refusal would have joined them.
 */

/**
 * A stand-in shaped exactly like the loader's own slice — the same rule it
 * applies, including that an EMPTY list means no restriction.
 */
const allow = (providers?: string[], models?: string[]) => ({
  isProviderAllowed: (p: string) => !providers?.length || providers.includes(p),
  isModelAllowed: (m: string) => !models?.length || models.includes(m),
  get: () => ({
    policy: {
      allowedProviders: providers,
      allowedModels: models,
      contact: 'it@acme.example',
    },
  }),
});

describe('modelRefusal', () => {
  it('allows everything with no policy', () => {
    expect(modelRefusal('openrouter', 'x/y', undefined)).toBeNull();
  });

  it('allows a provider and model the policy permits', () => {
    expect(modelRefusal('anthropic', 'claude-sonnet-5', allow(['anthropic']))).toBeNull();
  });

  it('refuses a provider outside the allowlist and names it', () => {
    const reason = modelRefusal('openrouter', 'x/y', allow(['anthropic', 'openai']));
    expect(reason).toBeTruthy();
    expect(reason!).toContain('openrouter');
    expect(reason!).toMatch(/org(anization)?['’]?s? polic/i);
  });

  it('says what IS allowed, because a refusal with no way forward is a dead end', () => {
    const reason = modelRefusal('openrouter', 'x/y', allow(['anthropic', 'openai']));
    expect(reason!).toContain('anthropic');
    expect(reason!).toContain('openai');
  });

  it('refuses a model outside the allowlist even on an allowed provider', () => {
    const reason = modelRefusal(
      'anthropic',
      'claude-opus-5',
      allow(['anthropic'], ['claude-sonnet-5'])
    );
    expect(reason).toBeTruthy();
    expect(reason!).toContain('claude-opus-5');
    expect(reason!).toContain('claude-sonnet-5');
  });

  it('names the contact when the policy carries one', () => {
    expect(modelRefusal('openrouter', 'x/y', allow(['anthropic']))!).toContain('it@acme.example');
  });

  it('treats an empty allowlist as no restriction, the way the loader does', () => {
    expect(modelRefusal('openrouter', 'x/y', allow([], []))).toBeNull();
  });

  it('is satisfied by the real OrgPolicyLoader, which allows all with no policy', () => {
    // The stand-in above is the CONTRACT; this is the class that has to meet
    // it. With no policy file loaded every predicate answers true, so a
    // machine with no org policy is unaffected by any of this.
    const loader = new OrgPolicyLoader();
    expect(modelRefusal('openrouter', 'x/y', loader)).toBeNull();
  });

  it('reports the PROVIDER first when both are outside the lists', () => {
    // Switching the model cannot fix a forbidden provider, so naming the
    // model first would send the user down the wrong road.
    const reason = modelRefusal('openrouter', 'x/y', allow(['anthropic'], ['claude-sonnet-5']));
    expect(reason!).toContain('openrouter');
    expect(reason!).not.toContain('x/y');
  });
});

describe('agentBlockMessage', () => {
  it('tells a user with no key to add one', () => {
    const msg = agentBlockMessage({ kind: 'no-key', provider: 'anthropic' });
    expect(msg).toContain('anthropic');
    expect(msg).toMatch(/key/i);
  });

  it('does NOT blame a missing key for a provider this build does not know', () => {
    // The old single sentence sent the user to Settings to add a key for a
    // provider that has no row there.
    const msg = agentBlockMessage({ kind: 'no-provider', provider: 'deepmind' });
    expect(msg).toContain('deepmind');
    expect(msg).not.toMatch(/API key/i);
  });

  it("passes a policy refusal through in the policy's own words", () => {
    const msg = agentBlockMessage({ kind: 'policy', reason: 'Acme allows only anthropic.' });
    expect(msg).toBe('Acme allows only anthropic.');
  });
});

/**
 * The four places the gate can be lost.
 *
 * `modelRefusal` is pure, so every case above passes on a build where nothing
 * calls it — the state these two fields shipped in. Comments are stripped
 * first, because the paragraph above each call names the symbol a gate is
 * looking for.
 */
describe('the gate reaches the places a model is chosen', () => {
  const chat = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'ipc', 'chat.ts'), 'utf-8')
  );

  // Each gate is matched by the CALL it makes and not by a range of the
  // file: the four ranges nest — the failover closure lives inside the
  // Agent literal inside ensureAgent — so a shared substring let one gate
  // cover another's loss. The mutation sweep is what said so.

  it('refuses at the one place an agent is born', () => {
    // The backstop: a model reaches here from a persisted chat row, from
    // workspace settings or from lastModel written before the policy
    // landed, so the choice is not the only place to check.
    expect(chat, 'ensureAgent never turns a refusal into a block').toMatch(
      /kind: 'policy', reason: refused/
    );
  });

  it('refuses the choice itself, so the status line cannot disagree', () => {
    expect(chat, 'ChangeModel accepts a model the policy forbids').toMatch(
      /modelRefusal\(provider, model, orgPolicy\)/
    );
  });

  it('will not fail over to a provider the policy forbids', () => {
    // The line above it already refuses a cloud fallback under localOnly —
    // same shape, same reason: nobody chose this swap, so a refusal has
    // nobody to tell. `fbProvider` exists only in that closure.
    expect(chat, 'failover can swap to a forbidden provider').toMatch(
      /modelRefusal\(fbProvider, fbModel/
    );
  });

  it('will not send the cheap tier to a forbidden model either', () => {
    // resolveFastModel picks on its own for titles and commit messages and
    // already refuses to cross vendors under localOnly. Both halves: the
    // cheap handle it resolved, and the current handle it falls back to.
    expect(chat, 'the cheap handle is not checked').toMatch(
      /modelRefusal\(cheap\.fastProvider\.id, cheap\.fastModel/
    );
    expect(chat, 'the fast-model fallback handle is not checked').toMatch(
      /if \(modelRefusal\(currentProvider, currentModel, orgPolicy\)\) return null;/
    );
  });

  it('the three dead ends stopped sharing one sentence', () => {
    const missingKey = chat.match(/No API key configured for/g) ?? [];
    expect(
      missingKey.length,
      'the missing-key sentence is still hand-written at each call site'
    ).toBe(0);
  });
});
