import { cn } from '@/lib/cn';

interface Props {
  size?: number;
  /** `ink` is the wordmark slab — the strongest ink of the theme with the V
   *  cut out of it (top bar). `quiet` is the same V on an elevated surface,
   *  for the account row where it sits among text. */
  tone?: 'ink' | 'quiet';
  className?: string;
}

/**
 * Vellum V slab — one glyph, two tones, no gradient (mock v4, 2026-09-05:
 * the charcoal slab with a silver gradient V was the one thing in the frame
 * that did not come from the theme's tokens). Same path as the web mark.
 */
export function BrandMark({ size = 28, tone = 'ink', className }: Props) {
  return (
    <span
      className={cn('vlm-brandmark', tone === 'quiet' && 'vlm-brandmark--quiet', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.33) }}
      aria-hidden
    >
      <svg viewBox="0 0 32 32" style={{ width: size * 0.72, height: size * 0.72 }} fill="none">
        <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" fill="currentColor" />
      </svg>
    </span>
  );
}
