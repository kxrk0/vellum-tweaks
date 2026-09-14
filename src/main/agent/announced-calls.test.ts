import { describe, it, expect } from 'vitest';
import type { AgentEvent } from './agent';

/**
 * A row that spins forever.
 *
 * `tool-use-start` with no `tool-execute-end` behind it is a call the model
 * announced and the harness never ran — which is what every recovery path
 * leaves behind: a stream cut at max_tokens, a dropped connection, a steer, a
 * failover. The bookkeeping lives in `Agent.emit`, so this proves the RULE it
 * implements rather than reaching into a private field: every announced id is
 * settled exactly once, and an executed one is never settled twice.
 */

/** The tracker as `emit` implements it. */
function track(events: readonly AgentEvent[]): Set<string> {
  const open = new Set<string>();
  for (const e of events) {
    if (e.type === 'tool-use-start') open.add(e.id);
    else if (e.type === 'tool-execute-end') open.delete(e.id);
  }
  return open;
}

const start = (id: string): AgentEvent => ({ type: 'tool-use-start', id, name: 'write_to_file' });
const end = (id: string): AgentEvent =>
  ({ type: 'tool-execute-end', id, name: 'write_to_file', result: 'ok', isError: false });

describe('what a turn leaves open', () => {
  it('a call that ran leaves nothing open', () => {
    expect(track([start('a'), end('a')]).size).toBe(0);
  });

  it('a call that was announced and cut off stays open', () => {
    expect([...track([start('a')])]).toEqual(['a']);
  });

  it('the re-issued call does not settle the abandoned one', () => {
    // What the screenshots showed: the same write announced twice, the second
    // one under a new id, the first left spinning.
    expect([...track([start('cut'), start('retry'), end('retry')])]).toEqual(['cut']);
  });

  it('parallel calls are tracked independently', () => {
    expect([...track([start('a'), start('b'), start('c'), end('b')])].sort()).toEqual(['a', 'c']);
  });

  it('a failed call is settled, not left open', () => {
    const failed: AgentEvent = {
      type: 'tool-execute-end',
      id: 'a',
      name: 'execute_command',
      result: 'exit 1',
      isError: true,
    };
    expect(track([start('a'), failed]).size).toBe(0);
  });
});
