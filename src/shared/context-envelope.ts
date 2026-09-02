/**
 * The envelope around everything the harness adds to a user message that
 * the user did not type: auto-context, @terminal / @git / @problems / @docs
 * expansions. The model reads it as part of the prompt; the renderer strips
 * it so the bubble and the replayed history show only the user's words.
 *
 * It used to be unmarked, and a user opened a chat to find their message
 * beginning "<!-- auto-context — semantically related code …" followed by
 * three chunks of node_modules (user report 2026-09-02).
 */
export const CONTEXT_OPEN = '<!-- vellum:context -->';
export const CONTEXT_CLOSE = '<!-- /vellum:context -->';

export function wrapContext(blocks: readonly string[]): string {
  const body = blocks.filter((b) => b.trim()).join('\n\n');
  return body ? `${CONTEXT_OPEN}\n${body}\n${CONTEXT_CLOSE}` : '';
}

/** The user's own words: the envelope gone, and the older unmarked
 *  auto-context block ("<!-- auto-context … -->" up to its "---" rule)
 *  gone too, so transcripts recorded before the envelope replay clean. */
export function stripContext(text: string): string {
  let out = text;
  const open = out.indexOf(CONTEXT_OPEN);
  const close = out.indexOf(CONTEXT_CLOSE);
  if (open !== -1 && close > open) {
    out = out.slice(0, open) + out.slice(close + CONTEXT_CLOSE.length);
  }
  out = out.replace(/^\s*<!-- auto-context[\s\S]*?\n\n---\n\n/, '');
  return out.replace(/^\s+/, '');
}
