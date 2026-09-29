import type { AutomationTrigger } from '@shared/types';
import type { TranslationKey } from '@/i18n/en';

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/**
 * An automation's trigger as a sentence someone can read aloud — the row's
 * main fact, so it is never a cron string or a bare number.
 */
export function triggerSentence(trigger: AutomationTrigger, tt: Translate): string {
  if (trigger.kind === 'daily') return tt('automations.daily', { time: trigger.at });
  if (trigger.kind === 'on-commit') return tt('automations.onCommit');
  if (trigger.kind === 'pr-review') return tt('automations.onPrReview');
  if (trigger.kind === 'pr-checks') return tt('automations.onPrChecks');
  if (trigger.kind === 'pr-mention') return tt('automations.onPrMention');
  if (trigger.kind === 'pr-auto-review') return tt('automations.onPrAutoReview');
  if (trigger.kind === 'issue-label') return tt('automations.onIssueLabel', { label: trigger.label });
  const { minutes } = trigger;
  if (minutes % 60 !== 0) return tt('automations.everyMinutes', { count: minutes });
  const hours = minutes / 60;
  return hours === 1 ? tt('automations.everyHour') : tt('automations.everyHours', { count: hours });
}

const DAY_MS = 86_400_000;

function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * When the next run is, in the viewer's locale: a clock time today, the
 * weekday within the week, a date past that. Overdue (the tick has not come
 * round yet) reads as "now", not as a time in the past.
 */
export function formatNextRun(ts: number, now: number, locale: string, tt: Translate): string {
  if (ts <= now) return tt('automations.dueNow');
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(ts);
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY_MS);
  if (days === 0) return tt('automations.todayAt', { time });
  if (days === 1) return tt('automations.tomorrowAt', { time });
  const day = new Intl.DateTimeFormat(locale, days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' }).format(ts);
  return tt('automations.dayAt', { day, time });
}

/** How long ago the last run started, in the viewer's own words for it. */
export function formatLastRun(ts: number, now: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const minutes = Math.round((ts - now) / 60_000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(hours / 24), 'day');
}
