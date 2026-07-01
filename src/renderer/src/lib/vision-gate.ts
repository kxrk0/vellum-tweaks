// Vision-capable model gate. Until the provider catalog carries a per-model
// vision flag, this whitelist is the single source of truth for whether the
// composer lets an image attachment through to the model. Patterns match model
// IDs (OpenRouter keeps the `provider/model` slug, e.g. "minimax/minimax-m3";
// native providers use their bare id, e.g. "claude-opus-4-8").
//
// A model that genuinely accepts images but isn't matched here gets a wrong
// "doesn't support image inputs" refusal — so add new vision models as they
// land rather than leaving the user blocked.
const VISION_PATTERNS = [
  /^claude-/,
  /^gpt-4o/,
  /^gpt-4-vision/,
  /^gemini-1\.5/,
  /^gemini-2\./,
  // MiniMax M3 is vision-capable (unlike the earlier text-only m2.5/abab line).
  // Unanchored so it matches the OpenRouter slug + a ":free" suffix:
  // "minimax/minimax-m3", "minimax/minimax-m3:free".
  /minimax-m3/i,
];

export function isVisionCapable(modelId: string): boolean {
  return VISION_PATTERNS.some((p) => p.test(modelId));
}
