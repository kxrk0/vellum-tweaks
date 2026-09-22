import type { ProviderId } from './types';

/**
 * Which environment variable carries each provider's key.
 *
 * `cli/bridge/provider-catalog.ts` already said this in its own words — "this
 * is the ONE place the mapping lives, because four hand-copied versions of it
 * is how Ollama came to be treated as keyless in three of them" — and then
 * three of the four were never converted:
 *
 *   /env        (cli-slash-commands.ts)  six names, no OLLAMA_API_KEY
 *   /api-keys   (cli-slash-commands.ts)  six providers, no ollama row at all
 *   /api-keys   (renderer slash-commands) ollama listed as "(local — no key)"
 *
 * Every one of those is wrong about the same provider, and it is the one this
 * install actually runs on: `providers/ollama.ts` is Ollama CLOUD at
 * `https://ollama.com/v1` with a Bearer key minted at ollama.com/settings/keys,
 * and 100% of measured traffic here goes to it and OpenRouter. A user who set
 * `OLLAMA_API_KEY` could ask three different surfaces whether it was set and be
 * told no, or told none was needed.
 *
 * It lives in `shared` because the renderer is one of the readers and cannot
 * import from `src/cli`. Pure data: no imports but the id union, so every host
 * can take it.
 *
 * `Record<ProviderId, string>` and not a partial: a provider added to the union
 * without an env var fails to compile, which is the direction the copies could
 * never see.
 */
export const PROVIDER_ENV_VARS: Record<ProviderId, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  // Google's SDK reads GEMINI_API_KEY; the id is `google` and the variable is
  // not, which is exactly the kind of pair a hand copy gets wrong.
  google: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  ollama: 'OLLAMA_API_KEY',
};

/** The variable for one provider. Total, so a caller never has to handle null. */
export function envVarFor(id: ProviderId): string {
  return PROVIDER_ENV_VARS[id];
}
