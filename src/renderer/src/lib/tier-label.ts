import type { Tier } from '@shared/types';
import { t } from '@/i18n';

/**
 * The plan, as a person reads it.
 *
 * Two surfaces name the tier — the settings account card and the sidebar's
 * bottom row — and a plan that reads "Free" in one place and "free" in the
 * other is two different claims about the same account. One function, so they
 * cannot drift.
 */
export function tierLabel(tier: Tier): string {
  if (tier === 'pro') return t('settings.planPro');
  if (tier === 'max') return t('settings.planMax');
  return t('settings.planFree');
}
