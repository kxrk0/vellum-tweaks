import { tryRepairJson } from '../providers/json-repair';

/**
 * A second opinion on a best-of-N race: the working model reads each lane's
 * diff and what the harness measured about it (checks, done-when lines, cost)
 * and names the one it would keep, with why. It recommends; the user keeps.
 * Lanes are numbered for the model, never named by model, so a lane is judged
 * by its work and not by which model wrote it.
 */

/** Each lane's diff shown to the judge; a race of four stays one request. */
export const MAX_JUDGED_DIFF_CHARS = 24 * 1024;

export interface JudgedLane {
  taskId: string;
  diff: string;
  /** The harness's own facts about it, already worded: checks, done-when, size, cost. */
  facts: string[];
  /** What the lane's model said it did. */
  summary?: string;
}

export const JUDGE_SYSTEM =
  'You compare several attempts at one coding task and recommend the one to keep. You judge the work, not the wording of its summary: correctness first, then whether the checks and the done-when commands pass, then how much of the task it covers, then how small and clear the change is. Answer with one JSON object and nothing else.';

export function buildJudgePrompt(brief: string, lanes: readonly JudgedLane[]): string {
  return [
    'The task every attempt was given:',
    '<brief>',
    brief,
    '</brief>',
    '',
    ...lanes.flatMap((lane, i) => {
      const cut = lane.diff.length > MAX_JUDGED_DIFF_CHARS;
      return [
        `## Attempt ${i + 1}`,
        ...lane.facts.map((f) => `- ${f}`),
        ...(lane.summary ? [`- It says: ${lane.summary.slice(0, 600)}`] : []),
        '```diff',
        cut ? `${lane.diff.slice(0, MAX_JUDGED_DIFF_CHARS)}\n[… cut at ${MAX_JUDGED_DIFF_CHARS / 1024} KB]` : lane.diff || '(no changes)',
        '```',
        '',
      ];
    }),
    `Answer as {"pick": <attempt number 1-${lanes.length}>, "why": "<two sentences: why this one, and what the others lack>"}.`,
  ].join('\n');
}

/** A question about one task's change: the reviewer's side question. */
export const TASK_QUESTION_SYSTEM =
  'You answer a question about a change a coding agent made. You see the task it was given, what it said it did, and its diff; answer from those, name the files and lines you mean, and say plainly when the diff does not show the answer. Be brief.';

/** A task's change is shown to a question at most this big. */
export const MAX_QUESTIONED_DIFF_CHARS = 60 * 1024;

export function taskQuestionPrompt(brief: string, summary: string | undefined, diff: string, question: string): string {
  const cut = diff.length > MAX_QUESTIONED_DIFF_CHARS;
  return [
    '<brief>', brief, '</brief>',
    ...(summary ? ['', `It said: ${summary.slice(0, 1200)}`] : []),
    '', '```diff', cut ? `${diff.slice(0, MAX_QUESTIONED_DIFF_CHARS)}\n[… cut at ${MAX_QUESTIONED_DIFF_CHARS / 1024} KB]` : diff || '(no changes)', '```',
    '', `Question: ${question}`,
  ].join('\n');
}

export type JudgeVerdict = { ok: true; index: number; why: string } | { ok: false; reason: string };

/** The model's answer, read leniently (a fence, trailing prose) and checked strictly. */
export function parseVerdict(text: string, laneCount: number): JudgeVerdict {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  const parsed = start >= 0 && end > start ? tryRepairJson(text.slice(start, end + 1)) : null;
  const pick = parsed?.pick;
  const why = parsed?.why;
  if (typeof pick !== 'number' || !Number.isInteger(pick) || pick < 1 || pick > laneCount) {
    return { ok: false, reason: 'The model did not name one of the attempts.' };
  }
  return { ok: true, index: pick - 1, why: typeof why === 'string' && why.trim() ? why.trim() : 'It gave no reason.' };
}
