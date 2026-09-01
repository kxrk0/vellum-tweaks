import type { AssistantTurn } from '@/stores/chat';
import { isExploreTool, isReadOnlyCommand } from './explore-tools';

/**
 * Segment a turn's body into what the timeline actually draws.
 *
 * The problem this solves is visible the moment a model reasons between every
 * tool call: the body arrives as tools, thinking, tools, thinking, tools — and
 * because grouping only ever looked INSIDE one tools-block, every call came out
 * as its own row with a "Thought" row wedged between each pair. Six searches
 * read as thirteen rows of alternating stripes, and the counted fold that was
 * supposed to absorb them never formed, because no two calls were ever
 * adjacent.
 *
 * A run of context-gathering is one activity whether or not the model thought
 * partway through it. Explore-class calls and the thinking between them merge
 * into a single run, in the order they happened; anything that changes the
 * world — a write, a build, an install — breaks the run, because those carry a
 * diff or an output the reader has to actually see.
 *
 * `execute_command` is judged by its COMMAND, not by its name. It used to break
 * every run on principle, so `ls`, `pwd` and `find` each took a row and the
 * Thought between each pair took another: seven stripes for one stretch of
 * looking around. Reading the workspace through a shell is still reading.
 */

export type ActivityMember =
  | { kind: 'tool'; id: string }
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number };

export type RenderSegment =
  | { kind: 'text'; text: string; blockIndex: number }
  | { kind: 'tool'; id: string }
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number }
  /** Two or more members that belong to one stretch of context-gathering. */
  | { kind: 'activity'; members: ActivityMember[] };

type Block = AssistantTurn['body'][number];

export interface ToolFacts {
  name: string;
  /** The shell command, when this is an execute_command call. */
  command?: string;
}

export function segmentBody(
  body: readonly Block[],
  toolFactsOf: (id: string) => ToolFacts | undefined
): RenderSegment[] {
  const out: RenderSegment[] = [];
  let run: ActivityMember[] = [];

  const flush = (): void => {
    if (run.length === 0) return;
    // One member is not a group — a counted header over a single row says
    // less than the row does, and costs a line to say it.
    if (run.length === 1) {
      const only = run[0]!;
      out.push(only.kind === 'tool' ? { kind: 'tool', id: only.id } : { ...only });
    } else {
      out.push({ kind: 'activity', members: run });
    }
    run = [];
  };

  body.forEach((block, blockIndex) => {
    if (block.kind === 'text') {
      // Whitespace between two tool groups is not the model speaking; letting
      // it break the run would split one stretch of work into two folds.
      if (!block.text.trim()) return;
      flush();
      out.push({ kind: 'text', text: block.text, blockIndex });
      return;
    }
    if (block.kind === 'thinking') {
      run.push({
        kind: 'thinking',
        text: block.text,
        startedAt: block.startedAt,
        ...(block.endedAt !== undefined ? { endedAt: block.endedAt } : {}),
      });
      return;
    }
    for (const id of block.ids) {
      const facts = toolFactsOf(id);
      const gathers =
        !!facts &&
        (isExploreTool(facts.name) ||
          (facts.name === 'execute_command' && isReadOnlyCommand(facts.command)));
      if (gathers) {
        run.push({ kind: 'tool', id });
      } else {
        flush();
        out.push({ kind: 'tool', id });
      }
    }
  });

  flush();
  return out;
}

/** Tool ids inside a segment, in order — for counts and for the group header. */
export function toolIdsOf(members: readonly ActivityMember[]): string[] {
  return members.filter((m): m is { kind: 'tool'; id: string } => m.kind === 'tool').map((m) => m.id);
}
