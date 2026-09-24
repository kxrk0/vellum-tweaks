import type { ProviderId } from './types';

/**
 * How hard the model thinks before it answers — one list, read by the
 * provider request, the desktop setting, the CLI preference and both `/effort`
 * commands, so a value one of them accepts is a value all of them accept.
 *
 * Unset means the provider's own default, which is where every request stayed
 * until 2026-09-25: the composer's dial went on 2026-07-05 at the user's call,
 * and the only way back is a command, not chrome.
 */
export const REASONING_EFFORTS = ['low', 'medium', 'high'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export function isReasoningEffort(v: unknown): v is ReasoningEffort {
  return typeof v === 'string' && (REASONING_EFFORTS as readonly string[]).includes(v);
}

/**
 * The providers whose adapter turns effort into a real request field — each
 * one checked, not assumed (`Provider.honoursEffort` is the fact;
 * `reasoning-effort.test.ts` holds this list to it). Anthropic maps it to the
 * extended-thinking budget. Ollama Cloud's OpenAI endpoint takes
 * `reasoning_effort`: measured 2026-09-25 on gpt-oss:120b, `low` roughly
 * halved the reasoning against the default, with streaming and tools, and a
 * model that does not reason (gemma4:31b) ignored the field with a 200.
 * Every other provider is left out until it is verified: a strict server
 * answers an unknown field with a 400, which would fail the turn.
 */
export const EFFORT_HONOURED_BY: readonly ProviderId[] = ['anthropic', 'ollama'];

/** Words that put a session back on the provider's own default. */
const DEFAULT_WORDS: readonly string[] = ['default', 'auto', 'off', 'none'];

export type EffortCommand =
  | { kind: 'show' }
  | { kind: 'set'; effort: ReasoningEffort | null }
  | { kind: 'error'; message: string };

/** `/effort`, `/effort low`, `/effort default` — the same on every surface. */
export function parseEffortArgs(raw: string): EffortCommand {
  const word = raw.trim().toLowerCase();
  if (!word) return { kind: 'show' };
  if (isReasoningEffort(word)) return { kind: 'set', effort: word };
  if (DEFAULT_WORDS.includes(word)) return { kind: 'set', effort: null };
  return { kind: 'error', message: `No effort called "${raw.trim()}". Use ${REASONING_EFFORTS.join(', ')}, or default.` };
}

/**
 * What the setting does for THIS provider, said plainly: a value set on a
 * provider with no verified field changes nothing, and saying "low" alone
 * would claim otherwise.
 */
export function effortSummary(effort: ReasoningEffort | null | undefined, provider: ProviderId | null): string {
  const head = effort ? `Reasoning effort: ${effort}.` : "Reasoning effort: the provider's default.";
  if (!effort || !provider || EFFORT_HONOURED_BY.includes(provider)) return head;
  return `${head} ${provider} has no verified effort setting, so it keeps its own default; Anthropic and Ollama Cloud apply it.`;
}
