import { getProvider } from '../providers/registry';
import { streamWithRetry } from '../providers/retry';
import type { ProviderId } from '@shared/types';

/**
 * One non-streaming turn on the model the USER is working with.
 *
 * Not `fast-model.ts`. That handle picks a cheap model for the jobs nobody
 * chose — commit messages, chat titles — and the brain is not one of those:
 * the user asked for this build, and the claims it produces carry the name of
 * the model that made them, so the model has to be the one they selected
 * (user call). It also means a build inherits whatever key, spend limit and
 * privacy policy that provider already runs under.
 */
export interface ActiveModelCallDeps {
  selection(): { provider: ProviderId; model: string } | null;
  apiKey(provider: ProviderId): Promise<string | null>;
}

export function makeActiveModelCall(
  deps: ActiveModelCallDeps
): (system: string, user: string) => Promise<string> {
  return async (system, user) => {
    const selection = deps.selection();
    if (!selection) throw new Error('No model selected — pick one in the composer first.');
    const provider = getProvider(selection.provider);
    if (!provider) throw new Error(`Unknown provider: ${selection.provider}`);
    const apiKey = await deps.apiKey(selection.provider);
    if (!apiKey) throw new Error(`No API key for ${selection.provider} — add one in Settings.`);

    const stream = streamWithRetry(() =>
      provider.stream(
        {
          model: selection.model,
          system,
          messages: [{ role: 'user', content: user }],
          tools: [],
          toolChoice: { type: 'none' },
        },
        apiKey
      )
    );

    const parts: string[] = [];
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') parts.push(chunk.text);
    }
    return parts.join('');
  };
}
