import { describe, it, expect } from 'vitest';
import { examplesForHints } from './tool-examples';

describe('examplesForHints', () => {
  it('shows the shape for a tool the workspace keeps failing on', () => {
    const out = examplesForHints(['`replace_in_file` has failed 40% of its 12 calls here.']);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('<<<<<<< SEARCH');
    expect(out[0]).toContain('BYTE FOR BYTE');
  });

  it('says nothing when the workspace is healthy', () => {
    expect(examplesForHints([])).toEqual([]);
  });

  it('ignores a hint about a tool with no example on file', () => {
    expect(examplesForHints(['`some_mcp_tool` has failed 50% of its 10 calls here.'])).toEqual([]);
  });

  it('caps how many examples ride along', () => {
    const hints = [
      '`replace_in_file` failed.',
      '`execute_command` failed.',
      '`write_to_file` failed.',
    ];
    expect(examplesForHints(hints, 2)).toHaveLength(2);
  });

  it('does not repeat a tool named by two hints', () => {
    const hints = ['`write_to_file` failed.', '`write_to_file` failed again.'];
    expect(examplesForHints(hints)).toHaveLength(1);
  });
});
