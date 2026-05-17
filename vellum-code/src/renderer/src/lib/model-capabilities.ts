/**
 * Per-model capability heuristics.
 *
 * Vellum exposes "raw" provider/model combinations to the agent loop, but
 * not every model can use the Anthropic tool_use API. Local models hosted
 * by Ollama and similar runtimes vary wildly — some support tool calling
 * (recent Llama / Qwen2.5), others fine-tune on Cline-style raw-XML
 * transcripts and emit unrenderable angle brackets in the text channel
 * instead of using the structured API (qwen3-coder, llama2, etc.).
 *
 * Strategy: conservative. False negatives (badging a model that actually
 * works) are an aesthetic annoyance; false positives (no badge, but the
 * model silently can't fire tools) are a UX trap. So:
 *
 *   - All hosted providers (Anthropic / OpenAI / Google / OpenRouter /
 *     Groq / DeepSeek) → trusted tool-capable.
 *   - Ollama → tool-capable only when the model name matches a known-good
 *     pattern. Unknown local models get the no-tools badge.
 */

import type { ProviderId } from './types';

const OLLAMA_TOOL_CAPABLE_PATTERNS: RegExp[] = [
  /^llama3\.(1|2|3)/,                 // llama3.1+ has function calling
  /^llama-3\.(1|2|3)/,
  /^qwen2\.5/,                        // qwen2.5 announced tool-calling support
  /^qwen2\.5-/,
  /^mixtral/,                         // mixtral supports tools
  /^mistral-nemo/,
  /^command-r/,                       // cohere command-r tool calling
  /^firefunction/,                    // fireworks firefunction
];

const OLLAMA_KNOWN_BAD_PATTERNS: RegExp[] = [
  /^qwen3-coder/i,                    // emits raw <arg_key> XML (Cline format)
  /^qwen3/i,                          // qwen3 base — same fine-tune lineage
  /coder-next/i,
  /^llama2/i,                         // pre-tool-calling era
  /^llama-2/i,
  /^codellama/i,
  /^deepseek-coder(?!-v2)/i,          // pre-v2 deepseek-coder lacks tools
];

export function modelSupportsTools(provider: ProviderId, model: string): boolean {
  // Hosted providers all expose tool_use via their respective APIs.
  // Edge cases (e.g. legacy gpt-3.5-instruct, claude-instant) are rare
  // enough that a fast "yes" beats maintaining a per-model whitelist.
  if (provider !== 'ollama') return true;

  const m = model.toLowerCase().trim();
  if (!m) return false;

  // Known-bad first — these have model cards that look capable but
  // actually emit raw XML when asked to use a tool.
  for (const re of OLLAMA_KNOWN_BAD_PATTERNS) {
    if (re.test(m)) return false;
  }
  // Known-good patterns.
  for (const re of OLLAMA_TOOL_CAPABLE_PATTERNS) {
    if (re.test(m)) return true;
  }
  // Unknown local model — conservative: badge it. User can verify and
  // we can extend OLLAMA_TOOL_CAPABLE_PATTERNS if it actually works.
  return false;
}

/**
 * Human-readable reason shown in the toast when a user switches to a
 * model that can't use tools. Keep terse — fits in a notification line.
 */
export function whyToolsUnavailable(provider: ProviderId, _model: string): string {
  if (provider === 'ollama') {
    return 'Local model — tool_use API not supported. Subagents, file edits, and shell tools will not fire.';
  }
  return 'This model does not support structured tool calls.';
}
