import type { TweakState } from '@renderer/stores/tweaks';

export interface CategoryGrade {
  /** A+ / A / B / C / D / F or '—' if no available items. */
  letter: string;
  /** 0..1, optimal-rate among available tweaks. */
  rate: number;
  /** How many available tweaks the user has actively applied. */
  applied: number;
  /** Recommended-pending — items with verdict 'recommended'. */
  pending: number;
  /** Total available (excludes 'skip'). */
  total: number;
}

/**
 * Compute a letter-grade for a category from its tweak list.
 *
 * The denominator is "available" tweaks (`verdict !== 'skip'`); skips are
 * not faults — they just don't apply to this hardware. Numerator is the
 * count of `optimal` verdicts (applied OR not-recommended-and-fine).
 *
 * Grade buckets are tighter at the top to make A's feel earned:
 *
 *   ≥ 0.95 → A+   ≥ 0.85 → A    ≥ 0.75 → B
 *   ≥ 0.60 → C    ≥ 0.40 → D    else  → F
 */
export function computeGrade(items: TweakState[]): CategoryGrade {
  const available = items.filter((t) => t.verdict !== 'skip');
  const total = available.length;
  if (total === 0) {
    return { letter: '—', rate: 1, applied: 0, pending: 0, total: 0 };
  }
  const optimal = available.filter((t) => t.verdict === 'optimal').length;
  const pending = available.filter((t) => t.verdict === 'recommended').length;
  const applied = available.filter((t) => t.applied).length;
  const rate = optimal / total;

  let letter = 'F';
  if (rate >= 0.95) letter = 'A+';
  else if (rate >= 0.85) letter = 'A';
  else if (rate >= 0.75) letter = 'B';
  else if (rate >= 0.6) letter = 'C';
  else if (rate >= 0.4) letter = 'D';

  return { letter, rate, applied, pending, total };
}
