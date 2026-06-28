/**
 * Secret detector — regex set ported from the CLI's prefs-store. Runs on
 * pasted text in ChatInput so the user gets a chance to abort before an
 * API key, AWS access key, GitHub token, or PEM private key gets pushed
 * into the chat history (and through that, the LLM provider's logs).
 *
 * We never echo the matched bytes — only the category label.
 */

const SECRET_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\bsk-ant-[a-zA-Z0-9_-]{32,}\b/, label: 'Anthropic API key' },
  { re: /\bsk-or-[a-zA-Z0-9-]{20,}\b/,   label: 'OpenRouter API key' },
  { re: /\bsk-[a-zA-Z0-9]{20,}\b/,       label: 'OpenAI / DeepSeek API key' },
  { re: /\bgsk_[a-zA-Z0-9]{30,}\b/,      label: 'Groq API key' },
  { re: /\bghp_[a-zA-Z0-9]{30,}\b/,      label: 'GitHub PAT' },
  { re: /\bgithub_pat_[a-zA-Z0-9_]{50,}\b/, label: 'GitHub fine-grained token' },
  { re: /\bAKIA[A-Z0-9]{16}\b/,          label: 'AWS access key id' },
  { re: /\bAIza[a-zA-Z0-9_-]{30,}\b/,    label: 'Google API key' },
  { re: /-----BEGIN [A-Z ]+ PRIVATE KEY-----/, label: 'PEM private key' },
];

export function detectSecret(text: string): string | null {
  // Order matters — sk-ant / sk-or are more specific than the generic sk-
  // catch-all, so they match first.
  for (const { re, label } of SECRET_PATTERNS) {
    if (re.test(text)) return label;
  }
  return null;
}
