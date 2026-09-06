/**
 * Chat-template control tokens a provider let through into the text.
 *
 * Gemma 4 over Ollama Cloud closed a sentence with `<channel|>` before its
 * tool call (user screenshot 2026-09-06); gpt-oss's harmony format has
 * `<|channel|>`, `<|message|>`, `<|start|>`, `<|end|>`, `<|call|>`,
 * `<|return|>`, `<|constrain|>`. None of them is a word the model meant to
 * say. They are struck from the text the model sent — and, when one stands
 * at the end, from the transcript through the same tail repair the other
 * leaks use.
 */

const TOKEN_RE = /<\|?(?:channel|message|start|end|call|return|constrain)\|>/g;

export function stripTemplateTokens(text: string): string {
  return text.replace(TOKEN_RE, '');
}

/** The trailing run of template tokens and whitespace, if the text ends in one. */
export function trailingTemplateTokens(text: string): string | null {
  const m = /(?:\s*<\|?(?:channel|message|start|end|call|return|constrain)\|>)+\s*$/.exec(text);
  return m && m[0].trim() ? m[0] : null;
}
