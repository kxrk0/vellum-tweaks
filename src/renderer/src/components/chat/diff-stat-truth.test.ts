// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { diffMetaOf } from './diff-preview';
import { stepMetaOf } from '@/lib/run-summary';
import type { ToolCallView } from '@/stores/chat';

/**
 * The number under an edit was wrong, and it was wrong in one direction.
 *
 * Every edit in the transcript read `+0 −N`: "Add background music loading"
 * came out as `+0 −10`, "Add level variable" as `+0 −4` (user screenshots,
 * 2026-09-19). Adding code cannot be zero additions, and the edits themselves
 * were landing — the files changed and the card said "Edited 1 file".
 *
 * Two parsers for one format. The tool accepts markers of FIVE or more
 * characters and takes `<<<<<<< REPLACE` as a divider, because gpt-oss:120b
 * sends six and reasons its way to the self-naming middle marker. The
 * preview's own parser required exactly seven. So a tolerant parse applied the
 * edit and the preview, finding no divider it recognised, read the entire hunk
 * as the SEARCH side: every line a deletion, no line an addition.
 *
 * The count is the visible half. The invisible half is that the preview drew
 * the whole hunk red for an edit that was half green.
 */

const call = (input: Record<string, unknown>): ToolCallView =>
  ({ name: 'replace_in_file', finalInput: input, status: 'done' }) as unknown as ToolCallView;

const SEVEN = ['<<<<<<< SEARCH', 'old', '=======', 'new', '>>>>>>> REPLACE'].join('\n');
const SIX = ['<<<<<< SEARCH', 'old', '======', 'new', '>>>>>> REPLACE'].join('\n');
const SELF_NAMED = ['<<<<<<< SEARCH', 'old', '<<<<<<< REPLACE', 'new', '>>>>>>> REPLACE'].join('\n');

describe('the ± count of an edit', () => {
  it('counts a seven-character diff, which always worked', () => {
    expect(diffMetaOf(call({ path: 'a.py', diff: SEVEN }))).toMatchObject({ added: 1, removed: 1 });
  });

  it('counts a SIX-character diff — the one the model actually sends', () => {
    // This read `{added: 0, removed: 4}`: no divider found, so the whole hunk
    // became the search side.
    expect(diffMetaOf(call({ path: 'a.py', diff: SIX }))).toMatchObject({ added: 1, removed: 1 });
  });

  it('counts a diff whose divider is `<<<<<<< REPLACE`', () => {
    expect(diffMetaOf(call({ path: 'a.py', diff: SELF_NAMED }))).toMatchObject({
      added: 1,
      removed: 1
    });
  });

  it('counts several blocks', () => {
    const two = [SIX, SIX].join('\n');
    expect(diffMetaOf(call({ path: 'a.py', diff: two }))).toMatchObject({ added: 2, removed: 2 });
  });

  it('counts a pure addition as an addition', () => {
    const grow = [
      '<<<<<< SEARCH',
      'import pygame',
      '======',
      'import pygame',
      'pygame.mixer.init()',
      'music = pygame.mixer.Sound("bg.wav")',
      '>>>>>> REPLACE'
    ].join('\n');
    // Three lines in, one out. The screenshot's `+0 −10` was this shape.
    expect(diffMetaOf(call({ path: 'a.py', diff: grow }))).toMatchObject({ added: 3, removed: 1 });
  });

  it('counts structured edits, which carry no markers at all', () => {
    expect(
      diffMetaOf(call({ path: 'a.py', edits: [{ search: 'old', replace: 'new\nnewer' }] }))
    ).toMatchObject({ added: 2, removed: 1 });
  });

  it('counts a structured deletion', () => {
    expect(
      diffMetaOf(call({ path: 'a.py', edits: [{ search: 'a\nb', replace: '' }] }))
    ).toMatchObject({ added: 0, removed: 2 });
  });
});

describe('what the step line paints', () => {
  it('hands the two numbers apart, so a removal is not painted green', () => {
    // One span with `tone: 'add'` carried the whole string, and
    // `.vlm-run-meta.is-add { color: var(--success) }` made `−7` green.
    const meta = stepMetaOf(call({ path: 'a.py', diff: SIX }));
    expect(meta).toMatchObject({ tone: 'diff', added: 1, removed: 1 });
  });

  it('says nothing when an edit changed nothing', () => {
    expect(stepMetaOf(call({ path: 'a.py', diff: 'not a diff at all' }))).toBeNull();
  });

  it('still reports a failure as a failure', () => {
    const failed = {
      name: 'replace_in_file',
      finalInput: { path: 'a.py', diff: SIX },
      isError: true,
      result: 'boom'
    } as unknown as ToolCallView;
    expect(stepMetaOf(failed)).toMatchObject({ tone: 'fail' });
  });
});

describe('while the call is still streaming', () => {
  const streaming = (partialJson: string): ToolCallView =>
    ({ name: 'replace_in_file', partialJson, status: 'running' }) as unknown as ToolCallView;

  it('shows a structured edit as it arrives, not after it lands', () => {
    const half = '{"path":"a.py","edits":[{"search":"old line","replace":"new';
    expect(diffMetaOf(streaming(half))).toMatchObject({ filePath: 'a.py', added: 1, removed: 1 });
  });

  it('shows the search side alone before the replacement starts', () => {
    const early = '{"path":"a.py","edits":[{"search":"old line"';
    expect(diffMetaOf(streaming(early))).toMatchObject({ added: 0, removed: 1 });
  });

  it('does not pair one block’s replacement with the next block’s search', () => {
    const two = '{"path":"a.py","edits":[{"search":"a"},{"search":"b","replace":"B"}]}';
    expect(diffMetaOf(streaming(two))).toMatchObject({ added: 1, removed: 2 });
  });

  it('still streams a marker diff, newlines JSON-escaped as they really arrive', () => {
    const half = '{"path":"a.py","diff":"<<<<<< SEARCH\nold\n======\nnew';
    expect(diffMetaOf(streaming(half))).toMatchObject({ added: 1, removed: 1 });
  });
});
