import type { ContentBlock, Message } from '../providers/types';
import type { BrainClaim } from './brain-doc';
import { verifyClaim } from './anchors';

/**
 * Lessons from a landed task, for the project brain.
 *
 * A task that merged took a path: it failed somewhere, found why, and fixed
 * it — and the next agent in this repository will walk into the same wall,
 * because nothing it reads remembers. When a task's work lands, its
 * transcript is read for that path (what failed, what it changed, how it
 * summed up) and the model the user works with is asked for at most a few
 * claims worth keeping: a pitfall, or a decision.
 *
 * Every claim must quote a line of a file as it is NOW (`verifyClaim`, the
 * same gate the build uses), so a lesson about code nobody read cannot get
 * in. And none is written until the user accepts it: the brain is the
 * repository's document, and a lesson is a proposal.
 */

export const MAX_LESSONS = 3;
/** The failures a digest carries: the path, not the whole log. */
const MAX_DIGEST_FAILURES = 12;
const MAX_DIGEST_EDITS = 16;
const MAX_LINE_CHARS = 240;
const MAX_SUMMARY_CHARS = 2_000;

export type LessonSection = 'pitfalls' | 'decisions';

export interface LessonCandidate {
  section: LessonSection;
  text: string;
  path: string;
  line: number;
  quote: string;
}

const EDIT_TOOLS = new Set(['write_to_file', 'replace_in_file']);
const clip = (s: string, n = MAX_LINE_CHARS): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};

function blocksOf(m: Message): ContentBlock[] {
  return typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
}

function resultText(b: Extract<ContentBlock, { type: 'tool_result' }>): string {
  const c = b.content as unknown;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (x && typeof x === 'object' && 'text' in x ? String((x as { text: unknown }).text) : '')).join(' ');
  return '';
}

/**
 * The task's path as the lesson model reads it: each failure (tool and its
 * first line), each file it changed, and how it summed up. Tool output past
 * the first line is left out — the wall is in the first line, the rest is
 * the agent's business.
 */
export function lessonDigest(history: readonly Message[]): { text: string; failures: number; edits: number } {
  const toolName = new Map<string, string>();
  const failures: string[] = [];
  const edits = new Set<string>();
  let summary = '';
  for (const m of history) {
    for (const b of blocksOf(m)) {
      if (b.type === 'tool_use') {
        toolName.set(b.id, b.name);
        const input = b.input as Record<string, unknown>;
        if (EDIT_TOOLS.has(b.name) && typeof input['path'] === 'string') edits.add(input['path']);
        if (b.name === 'attempt_completion' && typeof input['result'] === 'string') summary = input['result'];
      } else if (b.type === 'tool_result' && b.is_error) {
        const first = resultText(b).split('\n').find((l) => l.trim()) ?? '';
        if (first && failures.length < MAX_DIGEST_FAILURES) failures.push(`${toolName.get(b.tool_use_id) ?? 'tool'}: ${clip(first)}`);
      } else if (b.type === 'text' && m.role === 'assistant' && b.text.trim()) {
        summary = b.text;
      }
    }
  }
  const editList = [...edits].slice(0, MAX_DIGEST_EDITS);
  const text = [
    failures.length ? `What failed along the way:\n${failures.map((f) => `- ${f}`).join('\n')}` : 'Nothing failed along the way.',
    editList.length ? `Files it changed:\n${editList.map((p) => `- ${p}`).join('\n')}` : '',
    summary ? `How it summed up:\n${clip(summary, MAX_SUMMARY_CHARS)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { text, failures: failures.length, edits: editList.length };
}

export const LESSONS_SYSTEM = [
  'You read how a coding task went in a repository and keep what the NEXT agent working here would otherwise get wrong.',
  '',
  'Rules:',
  `- At most ${MAX_LESSONS} lessons, and none is a fine answer: most tasks teach nothing worth keeping.`,
  '- A pitfall is a trap in this codebase that cost the task a failure — a convention, an order, a command that does not work here. A decision is a design choice the task made that later work must respect.',
  '- Never restate what the task did, and never give generic advice ("write tests", "read the file first").',
  '- Anchor each lesson to ONE line of a file it changed: give the path, the line number, and that line quoted exactly as it is in the file.',
  '- One sentence each, in English, specific to this code.',
  '- Answer with JSON only: {"lessons":[{"section":"pitfalls","text":"…","path":"src/x.ts","line":12,"quote":"exact line"}]}',
].join('\n');

export function buildLessonsPrompt(title: string, digest: string): string {
  return `The task: ${title}\n\n${digest}`;
}

/** The lessons a model answered with, shape-checked; anything else is dropped. */
export function parseLessons(text: string): LessonCandidate[] {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text);
  const body = fenced ? fenced[1]! : text.slice(Math.max(0, text.indexOf('{')));
  let raw: unknown;
  try {
    raw = JSON.parse(body.trim());
  } catch {
    return [];
  }
  const list = (raw as { lessons?: unknown })?.lessons;
  if (!Array.isArray(list)) return [];
  return list
    .flatMap((item): LessonCandidate[] => {
      const o = (item ?? {}) as Record<string, unknown>;
      const section = o.section === 'pitfalls' || o.section === 'decisions' ? o.section : null;
      const textOk = typeof o.text === 'string' && o.text.trim();
      if (!section || !textOk || typeof o.path !== 'string' || typeof o.line !== 'number' || typeof o.quote !== 'string') return [];
      return [{ section, text: clip(o.text as string, 400), path: o.path.replace(/\\/g, '/'), line: o.line, quote: o.quote }];
    })
    .slice(0, MAX_LESSONS);
}

/** Keep the lessons whose quote is really on (or near) the line they name. */
export function verifyLessons(
  candidates: readonly LessonCandidate[],
  linesOf: (path: string) => string[] | null
): Array<{ section: LessonSection; claim: BrainClaim }> {
  return candidates.flatMap((c) => {
    const anchor = verifyClaim(c.quote, c.path, c.line, linesOf(c.path));
    return anchor ? [{ section: c.section, claim: { text: c.text, anchor, stale: false } }] : [];
  });
}
