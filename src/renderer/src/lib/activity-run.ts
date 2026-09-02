import type { AssistantTurn } from '@/stores/chat';

/**
 * Segment a turn's body into what the timeline actually draws.
 *
 * Everything the model does between two things it SAYS is one run. A read, a
 * search, a write, a command, the reasoning between them — one line in the
 * transcript: "Ran 15 commands (1 failed), created 2 files +389 −42 ›", with
 * every step behind the chevron in the order it happened. The prose around it
 * is the model's narration, and only narration divides the work.
 *
 * Two earlier rules are gone. Grouping used to look only INSIDE one
 * tools-block, so a model that reasons between every call produced tools,
 * thinking, tools, thinking — thirteen alternating rows for six searches,
 * and never a fold. Then a write or a command broke the run on principle,
 * which put a header above every stretch of reads and a card between them,
 * and the live status walked down the page with each split. A run is judged
 * by what surrounds it, not by what is in it.
 */

export type ActivityMember =
  | { kind: 'tool'; id: string }
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number };

export type RenderSegment =
  | { kind: 'text'; text: string; blockIndex: number }
  | { kind: 'tool'; id: string }
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number }
  /** Two or more members that belong to one stretch of work. */
  | { kind: 'activity'; members: ActivityMember[] };

type Block = AssistantTurn['body'][number];

export function segmentBody(body: readonly Block[]): RenderSegment[] {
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
      // it break the run would split one stretch of work into two rows.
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
    for (const id of block.ids) run.push({ kind: 'tool', id });
  });

  flush();
  return out;
}

/** Tool ids inside a segment, in order — for counts and for the group header. */
export function toolIdsOf(members: readonly ActivityMember[]): string[] {
  return members.filter((m): m is { kind: 'tool'; id: string } => m.kind === 'tool').map((m) => m.id);
}
