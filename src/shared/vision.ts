/**
 * Does this model accept image input?
 *
 * One rule, both processes. The composer asks before it attaches; the chat
 * handler asks before it sends. They used to be the same question answered in
 * one place only — the composer — and the composer's guard sat BELOW the
 * mid-run steering branch, so a message sent while the agent was working
 * skipped it entirely. On 2026-09-19 a 44 KB screenshot reached
 * `ollama/gpt-oss:120b` that way: it went into history, the provider replaced
 * it with the "this model takes text only" note, and the only thing that ever
 * said so was the model's own prose — four times, in Turkish, to a user who
 * could see the thumbnail in his own transcript.
 *
 * `supportsVision` is the answer whenever the provider states one. The
 * patterns are the fallback for the single case that has no metadata: the
 * model list for a provider has not been fetched yet. A fallback that says
 * yes wrongly costs a provider 400 the user can read; one that says no
 * wrongly blocks work that would have succeeded.
 */
const VISION_PATTERNS = [
  /^claude-/,
  /^gpt-4o/,
  /^gpt-4-vision/,
  /^gemini-1\.5/,
  /^gemini-2\./,
  /^deepseek-flash/,
  // MiniMax M3 is vision-capable (unlike the earlier text-only m2.5/abab line).
  // Unanchored so it matches the OpenRouter slug + a ":free" suffix:
  // "minimax/minimax-m3", "minimax/minimax-m3:free".
  /minimax-m3/i,
];

export function isVisionCapable(
  modelId: string,
  meta?: { supportsVision?: boolean } | undefined
): boolean {
  if (meta && typeof meta.supportsVision === 'boolean') return meta.supportsVision;
  return VISION_PATTERNS.some((p) => p.test(modelId));
}

/** Blocks that carry a picture, in either the renderer's shape or the
 *  provider's — both spell it `type: 'image'`. */
export function countImageBlocks(blocks: ReadonlyArray<{ type: string }>): number {
  return blocks.filter((b) => b.type === 'image').length;
}

/**
 * The refusal to show the user, or null when the message may go as it is.
 *
 * Named after what it returns rather than what it checks: every caller wants
 * the sentence, and building it in one place is what keeps the composer's
 * wording and the send handler's wording from drifting apart.
 */
export function visionRefusal(
  blocks: ReadonlyArray<{ type: string }>,
  modelId: string,
  meta?: { supportsVision?: boolean; displayName?: string } | undefined
): string | null {
  const images = countImageBlocks(blocks);
  if (images === 0) return null;
  if (isVisionCapable(modelId, meta)) return null;
  const name = meta?.displayName ?? modelId;
  const what = images === 1 ? 'image input' : `${images} images`;
  return `${name} doesn't accept ${what}. Pick a model that does, or send the message without the attachment.`;
}
