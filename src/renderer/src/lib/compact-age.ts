/**
 * How old, in as few characters as it takes.
 *
 * The rail's chat rows carried "4 hours ago", "9 days ago" — a sentence
 * fragment repeated down a 256px column, where the only part that differs
 * between two rows is the number and the unit (user call 2026-09-14, with the
 * reference). `4h`, `9d`, `2mo` says the same thing in the space a title can
 * use instead.
 *
 * Units step where the eye stops counting: minutes to an hour, hours to a
 * day, days to a month, months to a year. No "ago", no punctuation, and never
 * a zero — anything under a minute is `now`.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The average Gregorian month, so "2mo" does not drift against the calendar. */
const MONTH = 30.44 * DAY;
const YEAR = 365.25 * DAY;

export function compactAge(ts: number, now: number = Date.now()): string {
  const diff = now - ts;
  // A clock that is behind the timestamp (a machine that re-synced, a row
  // written a second in the future) says `now` rather than a negative age.
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < MONTH) return `${Math.floor(diff / DAY)}d`;
  if (diff < YEAR) return `${Math.floor(diff / MONTH)}mo`;
  return `${Math.floor(diff / YEAR)}y`;
}
