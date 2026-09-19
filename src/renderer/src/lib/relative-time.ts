/**
 * How long ago, in the register the chat rows already use.
 *
 * `now` is a parameter because a helper that reads the clock itself cannot be
 * tested, and this one is about to have a second caller.
 */
export function relativeTime(ts: number, now: number = Date.now()): string {
  const diffSec = Math.floor((now - ts) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  // Past a week the age stops being the useful fact and the date starts.
  // ISO so it reads the same on every machine.
  return new Date(ts).toISOString().slice(0, 10);
}
