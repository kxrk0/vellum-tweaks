// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { formatLastRun, formatNextRun, triggerSentence } from './automation-wording';
import { en } from '@/i18n/en';

const tt = (key: keyof typeof en, vars?: Record<string, string | number>): string =>
  en[key].replace(/\{(\w+)\}/g, (m, name: string) => (vars && name in vars ? String(vars[name]) : m));

const T0 = new Date(2026, 8, 24, 10, 30).getTime();
const HOUR = 3_600_000;

describe('triggerSentence', () => {
  it('reads an interval in the largest whole unit, and one hour as a word', () => {
    expect(triggerSentence({ kind: 'every', minutes: 45 }, tt)).toBe('Every 45 minutes');
    expect(triggerSentence({ kind: 'every', minutes: 60 }, tt)).toBe('Every hour');
    expect(triggerSentence({ kind: 'every', minutes: 180 }, tt)).toBe('Every 3 hours');
    expect(triggerSentence({ kind: 'every', minutes: 90 }, tt)).toBe('Every 90 minutes');
  });
});

describe('formatNextRun', () => {
  it('names the day relative to now, and an overdue run as now', () => {
    expect(formatNextRun(T0 + 2 * HOUR, T0, 'en-GB', tt)).toBe('today at 12:30');
    expect(formatNextRun(T0 + 22.5 * HOUR, T0, 'en-GB', tt)).toBe('tomorrow at 09:00');
    expect(formatNextRun(T0 + 3 * 24 * HOUR, T0, 'en-GB', tt)).toBe('Sunday at 10:30');
    expect(formatNextRun(T0 - 1000, T0, 'en-GB', tt)).toBe('now');
  });
});

describe('formatLastRun', () => {
  it('is relative, in the largest unit that fits', () => {
    expect(formatLastRun(T0 - 5 * 60_000, T0, 'en')).toBe('5 minutes ago');
    expect(formatLastRun(T0 - 3 * HOUR, T0, 'en')).toBe('3 hours ago');
    expect(formatLastRun(T0 - 48 * HOUR, T0, 'en')).toBe('2 days ago');
  });
});
