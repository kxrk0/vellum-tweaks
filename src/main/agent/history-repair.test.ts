import { describe, it, expect } from 'vitest';
import { repairToolFrames, INTERRUPTED_RESULT } from './history-repair';
import type { Message } from '../providers/types';

const asst = (...ids: string[]): Message => ({
  role: 'assistant',
  content: [
    { type: 'text', text: 'working' },
    ...ids.map((id) => ({ type: 'tool_use' as const, id, name: 'read_file', input: {} })),
  ],
});
const results = (...ids: string[]): Message => ({
  role: 'user',
  content: ids.map((id) => ({ type: 'tool_result' as const, tool_use_id: id, content: 'ok' })),
});
const said = (text: string): Message => ({ role: 'user', content: text });

const resultIds = (m: Message): string[] =>
  typeof m.content === 'string'
    ? []
    : m.content.filter((b) => b.type === 'tool_result').map((b) => (b as { tool_use_id: string }).tool_use_id);

describe('repairToolFrames', () => {
  it('returns the same array when every call was answered', () => {
    const history = [said('hi'), asst('a'), results('a'), asst(), said('again')];
    expect(repairToolFrames(history)).toBe(history);
  });

  it('answers a call the turn never got back to — the HTTP 400 case', () => {
    // The shape the user hit: three files written, the turn interrupted
    // between the assistant message and its results, then "devam et".
    const history = [said('build it'), asst('t1', 't2'), said('devam et')];
    const fixed = repairToolFrames(history);

    expect(fixed).not.toBe(history);
    expect(fixed).toHaveLength(4);
    expect(resultIds(fixed[2]!)).toEqual(['t1', 't2']);
    expect(fixed[3]).toBe(history[2]); // the user's message still follows
    const block = (fixed[2]!.content as { content: string }[])[0]!;
    expect(block.content).toBe(INTERRUPTED_RESULT);
  });

  it('closes a frame left open at the very end', () => {
    const fixed = repairToolFrames([said('go'), asst('t1')]);
    expect(fixed).toHaveLength(3);
    expect(resultIds(fixed[2]!)).toEqual(['t1']);
  });

  it('completes a PARTIAL frame in the message that already exists', () => {
    // One tool ran, the second was still running when the stop landed.
    const fixed = repairToolFrames([said('go'), asst('t1', 't2'), results('t1'), said('devam')]);
    expect(fixed).toHaveLength(4);
    expect(resultIds(fixed[2]!)).toEqual(['t1', 't2']);
  });

  it('drops a result that answers nothing', () => {
    // Compaction can clip the assistant message that asked for it; an
    // unanswered answer is the same rejection from the other side.
    const fixed = repairToolFrames([said('go'), results('ghost'), asst(), said('next')]);
    expect(fixed).toHaveLength(3);
    expect(fixed.some((m) => resultIds(m).length > 0)).toBe(false);
  });

  it('keeps the non-tool blocks of a message it repairs', () => {
    const history: Message[] = [
      said('go'),
      asst('t1'),
      { role: 'user', content: [{ type: 'text', text: 'and also this' }] },
    ];
    const fixed = repairToolFrames(history);
    const last = fixed[2]!.content as { type: string }[];
    expect(last.map((b) => b.type)).toEqual(['text', 'tool_result']);
  });

  it('does not let two open frames answer each other', () => {
    const fixed = repairToolFrames([said('go'), asst('t1'), asst('t2'), results('t2')]);
    expect(resultIds(fixed[2]!)).toEqual(['t1']);
    expect(fixed[3]!.role).toBe('assistant');
    expect(resultIds(fixed[4]!)).toEqual(['t2']);
  });

  it('marks a fabricated result as an error so the model does not read it as success', () => {
    const fixed = repairToolFrames([said('go'), asst('t1')]);
    const block = (fixed[2]!.content as { is_error?: boolean }[])[0]!;
    expect(block.is_error).toBe(true);
  });
});
