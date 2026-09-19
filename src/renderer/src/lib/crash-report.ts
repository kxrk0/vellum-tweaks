import type { CrashReport } from '@shared/types';

/**
 * The crash log, as something a person can read.
 *
 * `CrashReporter` has been appending to `userData/crashes.jsonl` since it
 * shipped — main-process throws, unhandled rejections, React error boundaries,
 * GPU process deaths — and `crash.list` / `crash.clear` were handled in main,
 * bridged and typed with no caller anywhere. So the record existed and nobody
 * could see it: a user whose window went blank last Tuesday had no way to find
 * out why, and neither did anyone helping them.
 *
 * `crash.send` stays unreachable on purpose. There is no endpoint configured
 * anywhere in this app, and a button that posts a stack trace to a URL nobody
 * runs is fake integration, not a feature.
 */

/** How many to show. Past this the list stops being a summary. */
export const CRASH_LIST_CAP = 20;

function when(ts: number, now: number): string {
  const secs = Math.max(0, Math.round((now - ts) / 1000));
  if (secs < 90) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 90) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 36) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** The first frame that is the app's own code, which is the one worth showing. */
export function firstOwnFrame(stack: string | undefined): string | null {
  if (!stack) return null;
  for (const raw of stack.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('at ')) continue;
    if (line.includes('node_modules') || line.includes('node:internal')) continue;
    return line.replace(/^at\s+/, '').slice(0, 120);
  }
  return null;
}

export function formatCrashes(reports: readonly CrashReport[], now = Date.now()): string {
  if (reports.length === 0) {
    return '# Crashes\n\nNothing recorded. The log lives in `userData/crashes.jsonl`.';
  }
  // Newest first: the one being asked about is almost always the last one.
  const sorted = [...reports].sort((a, b) => b.ts - a.ts);
  const shown = sorted.slice(0, CRASH_LIST_CAP);
  const lines = shown.map((r) => {
    const frame = firstOwnFrame(r.stack);
    const head = `- **${when(r.ts, now)}** · ${r.source} · ${r.type} — ${r.message.replace(/\s+/g, ' ').slice(0, 160)}`;
    return frame ? `${head}\n  \`${frame}\`` : head;
  });
  const more =
    sorted.length > shown.length ? [``, `_… and ${sorted.length - shown.length} older._`] : [];
  return [
    `# Crashes (${sorted.length})`,
    ``,
    ...lines,
    ...more,
    ``,
    `_Full reports with stacks: \`userData/crashes.jsonl\`. \`/crashes clear\` empties it._`,
  ].join('\n');
}
