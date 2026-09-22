/**
 * How much context this session actually has — one answer, because two
 * places needed it and only one of them computed anything.
 *
 * `Agent.getContextWindow` held the decision inline, so the only other
 * surface that states a window had no way to reach it: `WelcomeBox` printed
 * `'(1M context)'` as a hard-coded literal beside the version, on every
 * `vellum chat` launch, for every provider and every model. A session running
 * `gpt-oss:120b` at 131k was told it had a million.
 *
 * It was false on the CLI even for Claude. `AgentDeps.anthropic1M` is set by
 * `ipc/chat.ts` and by nothing in `src/cli`, so there `StreamRequest.beta1M`
 * is false, the `context-1m-2025-08-07` header is never sent, and the API
 * caps the request at 200k whatever the card said — while the compactor,
 * reading the same missing flag, fired at 75% of 200k. `getContextWindow`'s
 * own comment calls that compacting "~5× too early".
 *
 * The opt-in is the user's, and it stays that way: 1M is a priced beta, so
 * the flag is read from what they set (`vellum config set anthropic1MContext
 * true` on the CLI, the appearance setting on the desktop) and defaults off.
 * The gate on the model is strict because sending the header for one that
 * cannot take it is a hard 400.
 */

import { supports1MContext, CONTEXT_1M_WINDOW } from '../providers/anthropic';
import type { ProviderId } from '@shared/types';

/** What the fallback is when the catalogue does not carry the model: the
 *  compactor divides by this, so it needs a number rather than a null. */
const DEFAULT_WINDOW = 128_000;

export function contextWindowFor(
  providerId: ProviderId | string,
  modelId: string,
  models: ReadonlyArray<{ id: string; contextWindow?: number }>,
  opt1M: boolean
): number {
  if (providerId === 'anthropic' && opt1M && supports1MContext(modelId)) {
    return CONTEXT_1M_WINDOW;
  }
  return models.find((m) => m.id === modelId)?.contextWindow ?? DEFAULT_WINDOW;
}
