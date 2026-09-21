/**
 * Which provider and model an org policy permits, and why an agent could not
 * be built.
 *
 * `OrgPolicyLoader.isProviderAllowed` and `.isModelAllowed` have answered
 * correctly since they were written and were called from nowhere in `src`, so
 * `allowedProviders` / `allowedModels` were a file that parsed and a lock
 * entry nothing rendered.
 *
 * A model is chosen in four places and only one of them is the user choosing:
 * `ChangeModel`, `ensureAgent` (from a persisted chat row, from workspace
 * settings, or from `lastProvider`/`lastModel` written before the policy
 * landed), the failover swap, and the cheap tier that writes titles and commit
 * messages. The last three pick without being asked, which is why the gate is
 * a shared decision rather than a check on the button — the same conclusion
 * `resolveFastModel` and the failover closure already reached about
 * `localOnly`, one line above where this one goes.
 */

/** The slice of the policy this needs. `OrgPolicyLoader` satisfies it. */
export interface OrgModelPolicy {
  isProviderAllowed(provider: string): boolean;
  isModelAllowed(model: string): boolean;
  get(): {
    policy: {
      allowedProviders?: string[] | undefined;
      allowedModels?: string[] | undefined;
      contact?: string | undefined;
    } | null;
  };
}

const list = (names: string[] | undefined): string => (names ?? []).join(', ');

/**
 * Why this (provider, model) may not be used, or null to let it through.
 *
 * The PROVIDER is reported first when both are outside their lists: switching
 * the model cannot fix a forbidden provider, so naming the model would send
 * the user down the wrong road.
 */
export function modelRefusal(
  provider: string,
  model: string,
  policy?: OrgModelPolicy
): string | null {
  if (!policy) return null;
  const providerBad = !policy.isProviderAllowed(provider);
  const modelBad = !policy.isModelAllowed(model);
  if (!providerBad && !modelBad) return null;

  const p = policy.get().policy;
  const contact = p?.contact ? ` Contact: ${p.contact}` : '';
  // A refusal with no way forward costs a whole turn — the rule the tool
  // failure paths follow, applied to a person instead of a model.
  return providerBad
    ? `Your organization's policy does not allow the provider "${provider}". ` +
        `Allowed: ${list(p?.allowedProviders)}.${contact}`
    : `Your organization's policy does not allow the model "${model}". ` +
        `Allowed: ${list(p?.allowedModels)}.${contact}`;
}

/** Why no agent could be built for this turn. */
export type AgentBlock =
  | { kind: 'no-provider'; provider: string }
  | { kind: 'no-key'; provider: string }
  | { kind: 'policy'; reason: string };

/**
 * One sentence per reason.
 *
 * All three used to be `null` from `ensureAgent` and all three printed the
 * missing-key line, so an unknown provider id sent the user to Settings to add
 * a key for something with no row there.
 */
export function agentBlockMessage(block: AgentBlock): string {
  switch (block.kind) {
    case 'no-key':
      return `No API key configured for ${block.provider}. Open Settings to add one.`;
    case 'no-provider':
      return (
        `"${block.provider}" is not a provider this build knows, so no model ` +
        `could be resolved. Pick another one in Settings.`
      );
    case 'policy':
      return block.reason;
  }
}
