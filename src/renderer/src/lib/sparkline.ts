/**
 * Sparkline — text-mode chart using Unicode block characters.
 *
 * Maps each value to one of 8 increasing block heights:
 *
 *   ▁ ▂ ▃ ▄ ▅ ▆ ▇ █
 *
 * Empty input or all-zero input returns a row of `▁` placeholders so
 * the visual width stays predictable. Renders fine in any monospace
 * font (Vellum's design uses Geist Mono) and copies cleanly into
 * markdown blocks without HTML/SVG.
 */
const BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

export function sparkline(values: number[]): string {
  if (values.length === 0) return '';
  const max = Math.max(...values);
  if (max <= 0) return BLOCKS[0]!.repeat(values.length);
  return values
    .map((v) => {
      const clamped = Math.max(0, Math.min(v, max));
      const idx = Math.min(
        BLOCKS.length - 1,
        Math.floor((clamped / max) * (BLOCKS.length - 1) + 0.5)
      );
      return BLOCKS[idx]!;
    })
    .join('');
}
