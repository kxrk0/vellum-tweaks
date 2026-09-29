import type { Automation, AutomationDraft, AutomationMode, AutomationTrigger } from '@shared/types';

/**
 * When an automation is due, and what a valid one is.
 *
 * A run is anchored on the last one (or on the automation's creation), not on
 * the clock the app happened to start at. So a run that fell due while Vellum
 * was closed happens once when it opens — not zero times, which would make a
 * daily report silently skip every day the laptop slept through, and not once
 * per missed slot, which would flood the fleet after a weekend.
 */

/** An agent run every few minutes is a loop, not an automation, and it is
 *  spend nobody reads. */
export const MIN_INTERVAL_MINUTES = 15;
/** A week: past that it is a calendar entry, not a schedule. */
export const MAX_INTERVAL_MINUTES = 7 * 24 * 60;
export const MAX_NAME_CHARS = 80;
/** The brief a fleet task gets; a pasted document belongs in a file it reads. */
export const MAX_PROMPT_CHARS = 8_000;
/** A GitHub label's own limit. */
export const MAX_LABEL_CHARS = 50;

const MODES: readonly AutomationMode[] = ['agent', 'ask', 'debug'];
const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseDailyTime(at: string): { hour: number; minute: number } | null {
  const m = HH_MM.exec(at.trim());
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null;
}

/**
 * The next time `trigger` fires after the anchor — the last run, or the
 * creation when there has been none. Null when it is not on a clock at all.
 */
export function nextRunAt(trigger: AutomationTrigger, anchor: number): number | null {
  if (trigger.kind === 'every') return anchor + trigger.minutes * 60_000;
  if (trigger.kind === 'daily') {
    const at = parseDailyTime(trigger.at);
    if (!at) return null;
    const base = new Date(anchor);
    // Built from local fields, so a DST change moves the instant and keeps
    // the wall-clock time the user asked for.
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), at.hour, at.minute, 0, 0);
    if (candidate.getTime() <= anchor) candidate.setDate(candidate.getDate() + 1);
    return candidate.getTime();
  }
  return null;
}

/** When `a` next runs: after its last run, but never from before it was
 *  armed (see `Automation.armedAt`). */
export function nextRunFor(a: Pick<Automation, 'trigger' | 'armedAt' | 'enabled'>, lastRunAt: number | undefined): number | null {
  if (!a.enabled) return null;
  return nextRunAt(a.trigger, Math.max(lastRunAt ?? 0, a.armedAt));
}

export type DraftCheck = { ok: true; value: AutomationDraft } | { ok: false; reason: string };

/** Everything the form (or anything else) sends is checked here, once. */
export function validateAutomationDraft(raw: unknown): DraftCheck {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'An automation needs a name, a prompt and a trigger.' };
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!name) return { ok: false, reason: 'Give the automation a name.' };
  if (name.length > MAX_NAME_CHARS) return { ok: false, reason: `A name is at most ${MAX_NAME_CHARS} characters.` };
  const prompt = typeof r.prompt === 'string' ? r.prompt.trim() : '';
  if (!prompt) return { ok: false, reason: 'Say what the automation should do.' };
  if (prompt.length > MAX_PROMPT_CHARS) {
    return { ok: false, reason: `A prompt is at most ${MAX_PROMPT_CHARS} characters — put a longer brief in a file and point to it.` };
  }
  const mode = typeof r.mode === 'string' && (MODES as readonly string[]).includes(r.mode) ? (r.mode as AutomationMode) : null;
  if (!mode) return { ok: false, reason: `An automation runs in ${MODES.join(', ')} mode.` };
  const trigger = checkTrigger(r.trigger);
  if (typeof trigger === 'string') return { ok: false, reason: trigger };
  // A PR or issue automation's whole job is a commit that fixes something.
  if (isWatchTrigger(trigger) && mode !== 'agent') {
    return { ok: false, reason: 'A pull request or issue automation fixes code, so it runs in agent mode.' };
  }
  const id = typeof r.id === 'string' && r.id ? r.id : undefined;
  return {
    ok: true,
    value: { ...(id ? { id } : {}), name, prompt, trigger, mode, enabled: r.enabled !== false },
  };
}

function checkTrigger(raw: unknown): AutomationTrigger | string {
  if (!raw || typeof raw !== 'object') return 'Choose when the automation runs.';
  const t = raw as Record<string, unknown>;
  if (t.kind === 'every') {
    const minutes = t.minutes;
    if (typeof minutes !== 'number' || !Number.isInteger(minutes)) return 'An interval is a whole number of minutes.';
    if (minutes < MIN_INTERVAL_MINUTES) return `An automation runs at most every ${MIN_INTERVAL_MINUTES} minutes.`;
    if (minutes > MAX_INTERVAL_MINUTES) return 'An interval is at most a week — use a daily time instead.';
    return { kind: 'every', minutes };
  }
  if (t.kind === 'daily') {
    const at = typeof t.at === 'string' ? t.at.trim() : '';
    if (!parseDailyTime(at)) return 'A daily time is HH:MM, 24-hour — for example 09:00.';
    return { kind: 'daily', at };
  }
  if (t.kind === 'on-commit') return { kind: 'on-commit' };
  if (t.kind === 'pr-review') return { kind: 'pr-review' };
  if (t.kind === 'pr-checks') return { kind: 'pr-checks' };
  if (t.kind === 'pr-mention') return { kind: 'pr-mention' };
  if (t.kind === 'pr-auto-review') return { kind: 'pr-auto-review' };
  if (t.kind === 'issue-label') {
    const label = typeof t.label === 'string' ? t.label.trim() : '';
    if (!label) return 'Name the label that marks an issue for the agent.';
    if (label.length > MAX_LABEL_CHARS || /[,\n]/.test(label)) return `A label is one name of at most ${MAX_LABEL_CHARS} characters.`;
    return { kind: 'issue-label', label };
  }
  return 'Choose when the automation runs.';
}

export function isPullRequestTrigger(
  t: AutomationTrigger
): t is { kind: 'pr-review' } | { kind: 'pr-checks' } | { kind: 'pr-mention' } | { kind: 'pr-auto-review' } {
  return t.kind === 'pr-review' || t.kind === 'pr-checks' || t.kind === 'pr-mention' || t.kind === 'pr-auto-review';
}

/** Fired by what GitHub says, polled — not by a clock or a commit. */
export function isWatchTrigger(t: AutomationTrigger): boolean {
  return isPullRequestTrigger(t) || t.kind === 'issue-label';
}

/**
 * A PR automation's brief: the name first (the row's title), what fired it,
 * the fix brief for that pull request, then the user's standing instructions.
 */
export function prAutomationBrief(a: Pick<Automation, 'name' | 'prompt'>, context: string, fixBrief: string): string {
  return [a.name, '', context, '', fixBrief, '', 'Standing instructions for this automation:', a.prompt].join('\n');
}

/**
 * The fleet task's brief. Its first line is the automation's name, which is
 * what the task row and the archived transcript are titled by; what fired it
 * (a commit) comes next, then the user's own prompt.
 */
export function automationBrief(a: Pick<Automation, 'name' | 'prompt'>, context: string | null): string {
  return [a.name, '', ...(context ? [context, ''] : []), a.prompt].join('\n');
}
