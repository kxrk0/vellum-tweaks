import type { ToolCallView } from '@/stores/chat';
import type { ActivityMember } from '@/lib/activity-run';
import { thinkingKey } from '@/lib/run-summary';

/**
 * Run presentation — turning a stretch of work into something a human reads.
 *
 * "Every step is its own line" is the register; this is what keeps it
 * readable. A real turn is mostly repetition and short pauses: a model that
 * reasons for a second before each call, and tries the same edit six times,
 * produced twenty-five rows of which about four carried information. None of
 * that is hidden here — it is *folded*, and the Inspect rail still holds every
 * call in order.
 *
 * Four judgements, all on consecutive members:
 *
 *  1. A thought under `THINK_FLOOR_MS` is not an event, it is the pause before
 *     one: it becomes a brain chip on the step it led to. A thought that is
 *     long — or still arriving, which is the live state of the turn — keeps
 *     its own line.
 *  2. Consecutive calls with the same name, target and outcome are one row
 *     with a `×N`. The repetition is the story: `Fix card:hover ×4 — failed`
 *     says the agent is stuck, which six identical rows in a row do not.
 *  3. A step that FAILED and was immediately retried to success is one step
 *     that took two attempts, not two steps. It keeps the failed row's key, so
 *     the row is the same element and the outcome changes inside it rather
 *     than a dead row being left above a live one (user screenshot
 *     2026-09-13: the same sentence twice, `failed` over `+5 −3`). The attempt
 *     count rides as a chip, the head still counts the failure, and Inspect
 *     still holds both calls.
 *  4. Nothing else is merged. A run that reads A, then B, then A is three
 *     steps, because that is what happened.
 */

/** A short thought with no step yet to ride on — the line that stands in
 *  for one until the call it precedes arrives. */
interface TrailingThought {
  memberIndex: number;
  text: string;
  startedAt: number;
  endedAt: number;
  secs: number;
}

/** Below this a thought is not an event, it is the pause before one. */
const THINK_FLOOR_MS = 4000;

/** More steps than this and the middle folds: the head says how it started,
 *  the tail says where it is. Only reachable once a run is expanded. */
const RUN_WINDOW = 8;
const RUN_HEAD = 3;
const RUN_TAIL = 4;

/** The fields a call is "about" — what makes two calls the same call. */
const TARGET_FIELDS = ['path', 'command', 'pattern', 'query', 'url', 'symbol', 'name'] as const;

export interface ThoughtChip {
  secs: number;
  count: number;
}

export type RunStep =
  | {
      kind: 'thinking';
      key: string;
      /** Index in the run's members — how Inspect addresses a thought. */
      memberIndex: number;
      text: string;
      startedAt: number;
      endedAt?: number;
      secs: number;
    }
  | {
      kind: 'tool';
      key: string;
      sig: string;
      /** The most recent call in the group — the one whose state is current. */
      id: string;
      /** Every call the row stands for, in order. */
      ids: string[];
      count: number;
      /** Attempts that failed before the one this row now shows. */
      retries: number;
      thought: ThoughtChip | null;
    };

export interface RunPresentation {
  steps: RunStep[];
  /** Steps the window drops from the middle (0 = everything is shown). */
  hidden: number;
  /** Every call in the run, in order — what the header sentence counts. */
  tools: ToolCallView[];
  failed: number;
  live: boolean;
}

export function isFailedCall(tool: ToolCallView): boolean {
  return tool.isError === true || tool.status === 'error';
}

/** Field separator inside a signature — a character no tool name, path or
 *  command contains, so the three parts can be read back apart. */
const SIG_SEP = String.fromCharCode(0);

/** The model's own sentence about the call, which is what the row SHOWS. */
function reasonOf(tool: ToolCallView): string {
  const reason = (tool.finalInput ?? {})['reason'];
  return typeof reason === 'string' ? reason.trim() : '';
}

/** Name + target + outcome + the stated intent. The first three decide whether
 *  two calls are the same call; the fourth is what the reader actually reads,
 *  and it is carried so a retry can be recognised by it. */
export function signatureOf(tool: ToolCallView): string {
  const input = tool.finalInput ?? {};
  let target = '';
  for (const field of TARGET_FIELDS) {
    const value = input[field];
    if (typeof value === 'string' && value) {
      target = value;
      break;
    }
  }
  const outcome = isFailedCall(tool) ? 'err' : 'ok';
  return [tool.name, target, outcome, reasonOf(tool)].join(SIG_SEP);
}

/**
 * Is `next` the same step as `prev`, succeeding where it failed?
 *
 * Same tool, outcome err → ok, and either the same target OR the same stated
 * intent. The intent matters because it is what the row SHOWS: the transcript
 * renders `reason` in preference to the command, so a model that retried the
 * same step with a DIFFERENT command left two rows reading the same sentence,
 * one `exit 2` above one `exit 0` (user screenshot 2026-09-14). Matching on
 * the target alone could not see that they were one step.
 *
 * A second failure is not a retry, and neither is a different intent on the
 * same file — both keep their own row.
 */
export function isRetryOf(prevSig: string, nextSig: string): boolean {
  const p = prevSig.split(SIG_SEP);
  const n = nextSig.split(SIG_SEP);
  if (p[0] !== n[0] || p[2] !== 'err' || n[2] !== 'ok') return false;
  const sameTarget = p[1] === n[1];
  const sameIntent = !!p[3] && p[3] === n[3];
  return sameTarget || sameIntent;
}

function mergeThought(a: ThoughtChip | null, b: ThoughtChip | null): ThoughtChip | null {
  if (!a) return b;
  if (!b) return a;
  return { secs: a.secs + b.secs, count: a.count + b.count };
}

/**
 * Demotion happens LIVE too.
 *
 * For one day it did not: a short thought kept its line while the run was
 * being written, on the theory that a line turning into a chip under the eye
 * reads as a row vanishing. What it actually produced is the screenshot that
 * killed it — a live run of nothing but `Thought for 1s — …` rows, with the
 * calls between them pushed out of the window, and the same conversation
 * reopened after a restart showing the tools it had hidden (user report
 * 2026-09-14, gpt-oss:120b). Reasoning is not the work; it is what happens
 * between two pieces of it.
 *
 * Nothing blinks out, because a short thought only becomes a chip when the
 * step it led to ARRIVES, and that step takes the line the thought was
 * holding. Until then the pause keeps its own row: still arriving, it reads
 * "Thinking…"; finished with no call yet, it is the trailing line below.
 */
export function presentRun(
  members: readonly ActivityMember[],
  calls: Record<string, ToolCallView>
): RunPresentation {
  const steps: RunStep[] = [];
  const tools: ToolCallView[] = [];
  let failed = 0;
  let live = false;

  // Short thoughts seen since the last step, waiting for the step they led to.
  let pending: ThoughtChip | null = null;
  // A lone trailing thought has no step to ride on: it keeps the line it
  // would otherwise have been demoted out of, so a turn that ends mid-thought
  // still says what it is thinking about.
  let trailing: TrailingThought | null = null;

  for (let i = 0; i < members.length; i += 1) {
    const member = members[i]!;

    if (member.kind === 'thinking') {
      const streaming = member.endedAt === undefined;
      const secs = streaming
        ? 0
        : Math.max(1, Math.round((member.endedAt! - member.startedAt) / 1000));

      if (streaming || secs * 1000 >= THINK_FLOOR_MS) {
        // Two thinking blocks with nothing between them are ONE deliberation
        // that the stream split — a model that reasons in bursts emitted six
        // of them in a row and the run drew six lines, which reads as the
        // same thought arriving over and over (user report 2026-09-14). They
        // fold into the step already standing: its words continue, its clock
        // runs to the end of the last one.
        const open = steps[steps.length - 1];
        if (open && open.kind === 'thinking') {
          // The words CONTINUE rather than replace: the line shows the
          // opening of the thought and must not change under the eye, and the
          // disclosure below it shows the whole deliberation.
          open.text = `${open.text}
${member.text}`;
          if (member.endedAt !== undefined) open.endedAt = member.endedAt;
          else delete open.endedAt;
          open.secs = Math.max(
            1,
            Math.round(((member.endedAt ?? Date.now()) - open.startedAt) / 1000)
          );
          pending = null;
          trailing = null;
          continue;
        }
        // A real deliberation is the state of the turn, not a pause in it.
        steps.push({
          kind: 'thinking',
          key: thinkingKey(i),
          memberIndex: i,
          text: member.text,
          startedAt: member.startedAt,
          ...(member.endedAt !== undefined ? { endedAt: member.endedAt } : {}),
          secs,
        });
        pending = null;
        trailing = null;
      } else {
        pending = mergeThought(pending, { secs, count: 1 });
        // A burst of short thoughts is ONE pause the stream split, the same
        // way a burst of long ones is one deliberation: the trailing line
        // keeps the first member's index — so it is the same element while it
        // grows — and carries every word, so opening it shows the whole thing.
        if (trailing) {
          trailing.text = `${trailing.text}\n${member.text}`;
          trailing.endedAt = member.endedAt!;
          trailing.secs += secs;
        } else {
          trailing = {
            memberIndex: i,
            text: member.text,
            startedAt: member.startedAt,
            endedAt: member.endedAt!,
            secs,
          };
        }
      }
      continue;
    }

    const tool = calls[member.id];
    // A call the store has not seen yet renders nothing, exactly as before.
    if (!tool) continue;

    tools.push(tool);
    if (isFailedCall(tool)) failed += 1;
    if (tool.status === 'pending' || tool.status === 'running') live = true;

    const sig = signatureOf(tool);
    const prev = steps[steps.length - 1];
    if (prev && prev.kind === 'tool' && prev.sig === sig) {
      prev.ids.push(tool.id);
      prev.id = tool.id;
      prev.count += 1;
      prev.thought = mergeThought(prev.thought, pending);
    } else if (prev && prev.kind === 'tool' && isRetryOf(prev.sig, sig)) {
      // The row that failed becomes the row that worked. `key` is deliberately
      // left alone: React keeps the element, so the change is a change of
      // state in one line instead of a removal and an insertion.
      prev.ids.push(tool.id);
      prev.id = tool.id;
      prev.retries += prev.count;
      prev.count = 1;
      prev.sig = sig;
      prev.thought = mergeThought(prev.thought, pending);
    } else {
      steps.push({
        kind: 'tool',
        key: tool.id,
        sig,
        id: tool.id,
        ids: [tool.id],
        count: 1,
        retries: 0,
        thought: pending,
      });
    }
    pending = null;
    trailing = null;
  }

  if (pending && trailing) {
    steps.push({
      kind: 'thinking',
      key: thinkingKey(trailing.memberIndex),
      memberIndex: trailing.memberIndex,
      text: trailing.text,
      startedAt: trailing.startedAt,
      endedAt: trailing.endedAt,
      secs: pending.secs,
    });
  }

  const hidden = steps.length > RUN_WINDOW ? steps.length - (RUN_HEAD + RUN_TAIL) : 0;

  return { steps, hidden, tools, failed, live };
}

/**
 * The steps to draw: head, tail, and how many the middle is hiding. `showAll`
 * is what the `… N more steps` row sets — the window is a convenience, never
 * a ceiling on what the reader is allowed to see.
 */
export function windowRun(
  steps: readonly RunStep[],
  showAll: boolean
): { head: RunStep[]; tail: RunStep[]; hidden: number } {
  if (showAll || steps.length <= RUN_WINDOW) {
    return { head: [...steps], tail: [], hidden: 0 };
  }
  return {
    head: steps.slice(0, RUN_HEAD),
    tail: steps.slice(steps.length - RUN_TAIL),
    hidden: steps.length - (RUN_HEAD + RUN_TAIL),
  };
}

/** A run worth a header: one step is the line, two or more is a stretch. */
export function runNeedsHeader(presentation: RunPresentation): boolean {
  return presentation.steps.length > 1;
}
