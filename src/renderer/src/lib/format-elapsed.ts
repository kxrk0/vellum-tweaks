/** "1m 12s" / "8s" / "<1s" — the one elapsed format every header and row uses.
 *
 *  A sub-second reading floors to `<1s`, never `0s`: "Worked for 0s" over a
 *  turn that plainly did three things reads as a broken clock, and a live
 *  "Working for 0s" on the first tick does the same. The thinking rows have
 *  always said `<1s`; this is the same floor, in the shared place. */
export function formatElapsed(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 1000) return '<1s';
  const secs = Math.floor(clamped / 1000);
  const mins = Math.floor(secs / 60);
  return mins > 0 ? `${mins}m ${String(secs % 60).padStart(2, '0')}s` : `${secs}s`;
}
