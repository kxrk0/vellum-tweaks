import { describe, it, expect } from 'vitest';
import { orbStateFor } from './RunOrb';
import type { ToolCallView } from '@/stores/chat';

/**
 * The orb is the one moving thing in a run, so what it shows is a claim about
 * what is happening right now — not a summary of what the run has done.
 */

const call = (
  name: string,
  status: ToolCallView['status'] = 'done'
): ToolCallView =>
  ({ id: name, name, status, input: {}, finalInput: {} }) as unknown as ToolCallView;

describe('orbStateFor', () => {
  it('shows nothing for a run that is not live', () => {
    expect(orbStateFor([call('read_file')], false)).toBeNull();
  });

  it('shows nothing for a live run with no calls at all', () => {
    expect(orbStateFor([], true)).toBeNull();
  });

  it('follows the call IN FLIGHT, not the first or the loudest', () => {
    // A stretch that reads two files and then writes one is writing, and the
    // mark has to say so while it happens.
    const state = orbStateFor(
      [call('read_file'), call('read_file'), call('write_to_file', 'running')],
      true
    );
    expect(state).toBe('composing');
  });

  it('takes the LAST pending call when several are', () => {
    const state = orbStateFor(
      [call('read_file', 'running'), call('execute_command', 'pending')],
      true
    );
    expect(state).toBe('working');
  });

  it('falls back to the last call when nothing is pending', () => {
    // `live` comes from the run, which counts a call as live a beat before the
    // status lands; with nothing pending the last call is what the eye was
    // last told.
    expect(orbStateFor([call('write_to_file'), call('search_files')], true)).toBe('searching');
  });

  it('gives the three read-shaped classes one gesture', () => {
    for (const name of ['read_file', 'search_files', 'list_files']) {
      expect(orbStateFor([call(name, 'running')], true)).toBe('searching');
    }
  });

  it('answers for a tool it has never heard of rather than blanking', () => {
    // `runClass` answers `other` for anything unmapped — an MCP tool, a plugin
    // tool, a skill tool — and a live run with no mark would read as settled.
    expect(orbStateFor([call('mcp__probe__ping', 'running')], true)).toBe('working');
  });
});
