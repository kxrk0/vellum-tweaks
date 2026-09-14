/**
 * Does this model accept images?
 *
 * The provider knows. `ModelMetadata.supportsVision` is stated in every static
 * catalogue and derived from OpenRouter's own `modalities` for everything
 * else — and it was dropped on the floor at the IPC boundary, so the composer
 * had nothing to consult and guessed from the model id instead. A six-pattern
 * whitelist is wrong the moment a provider ships anything: DeepSeek Flash is
 * marked `supportsVision: true` in its own catalogue and the composer still
 * refused every screenshot with "switch to a vision-capable model
 * (claude-*, gpt-4o, gemini-1.5+)" (user screenshot 2026-09-14).
 *
 * So the flag is the answer whenever there is one. The patterns stay as the
 * fallback for the one case that has no metadata — the model list for a
 * provider has not been fetched yet — and a fallback that says yes wrongly
 * costs a provider 400 the user can read, while one that says no wrongly
 * blocks work that would have succeeded.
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
