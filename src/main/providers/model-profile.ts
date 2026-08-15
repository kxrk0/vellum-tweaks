import type { ProviderId } from '@shared/types';

/**
 * What a given model can actually be trusted to do inside an agent loop.
 *
 * The harness used to hand every model the same contract: ~116 tool
 * definitions, unlimited iterations, terse prompts. Frontier models cope;
 * smaller local ones don't — they pick the wrong tool out of a long list,
 * emit malformed arguments, and lose the thread across steps. Rather than
 * degrade the experience for everyone, the loop adapts per model.
 *
 * Classification is by model id because that is the only thing every provider
 * agrees on. It is deliberately coarse: three tiers, each with a defensible
 * default, and an explicit "unknown → middle tier" so a new model is never
 * crippled by an unrecognised name.
 */

export type ModelTier = 'frontier' | 'capable' | 'compact';

/**
 * Which house style the model was trained to follow.
 *
 * Separate from tier: tier is how much a model can be trusted, family is what
 * kind of instruction it responds to. A frontier Claude and a frontier GPT are
 * equally capable and want visibly different prompts — Claude works better with
 * a terse contract and no worked examples, GPT with explicit step ordering and
 * a shown output shape.
 */
export type PromptFamilyId = 'anthropic' | 'openai' | 'generic';

export interface ModelProfile {
  tier: ModelTier;
  /** Whether tool arguments arrive well-formed often enough to trust. */
  jsonReliability: 'high' | 'low';
  /** Ask for one tool call per step and spell out argument shapes. */
  needsExamples: boolean;
}

const PROFILES: Record<ModelTier, Omit<ModelProfile, 'tier'>> = {
  frontier: { jsonReliability: 'high', needsExamples: false },
  capable: { jsonReliability: 'high', needsExamples: false },
  compact: { jsonReliability: 'low', needsExamples: true },
};

/** Parameter count parsed out of an id: `gemma4:31b`, `gpt-oss:20b-cloud`. */
function paramBillions(modelId: string): number | null {
  const m = /[:\-@]?(\d+(?:\.\d+)?)\s*b\b/i.exec(modelId);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

const FRONTIER_RE = /(claude-(opus|sonnet)|gpt-5|gpt-4\.1|gpt-4o(?!-mini)|o[34](-|$)|gemini-[23](\.\d+)?-pro|grok-4)/i;
const CAPABLE_RE = /(claude-haiku|gpt-4o-mini|gpt-4-turbo|gemini-.*flash|deepseek-(v3|r1|chat|coder)|qwen3-coder|kimi-k2|glm-4|llama-?3\.[13]-70|mistral-large|codestral)/i;

export function tierForModel(providerId: ProviderId, modelId: string): ModelTier {
  const id = modelId.toLowerCase();
  if (FRONTIER_RE.test(id)) return 'frontier';

  // A trillion-parameter cloud model is not "compact" whatever its family
  // name suggests; size wins over the pattern lists when it is stated.
  const params = paramBillions(id);
  if (params !== null) {
    if (params >= 100) return 'capable';
    if (params <= 34) return 'compact';
  }

  if (CAPABLE_RE.test(id)) return 'capable';
  // Locally-served models with no size hint are usually small.
  if (providerId === 'ollama') return 'compact';
  // Unknown hosted model — assume the middle tier rather than punishing it.
  return 'capable';
}

export function profileForModel(providerId: ProviderId, modelId: string): ModelProfile {
  const tier = tierForModel(providerId, modelId);
  return { tier, ...PROFILES[tier] };
}

/**
 * Which prompt family to write for.
 *
 * Keyed on the model id first, because a model reached through a router
 * (OpenRouter, Groq) is still the model it is — `anthropic/claude-sonnet-4`
 * over OpenRouter wants the Anthropic prompt, not the defensive one. Only when
 * the id says nothing does the provider decide, and the fallback is `generic`:
 * an unrecognised model is likelier to need the explicit contract than to be
 * hurt by it.
 */
export function familyForModel(providerId: ProviderId, modelId: string): PromptFamilyId {
  const id = modelId.toLowerCase();
  if (/claude/.test(id)) return 'anthropic';
  // gpt-oss is an open-weights model wearing the name; it behaves like the
  // generic tier and needs the naming discipline the real GPTs do not.
  if (/gpt-oss/.test(id)) return 'generic';
  if (/(^|[/\-])(gpt-|o[34]($|-))/.test(id)) return 'openai';
  if (providerId === 'anthropic') return 'anthropic';
  if (providerId === 'openai') return 'openai';
  return 'generic';
}
