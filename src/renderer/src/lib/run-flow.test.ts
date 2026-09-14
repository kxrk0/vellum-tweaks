import { describe, it, expect } from 'vitest';
import { stepFlow } from './run-flow';

describe('stepFlow', () => {
  it('lets the observing tools leave a trail', () => {
    // Each one only makes sense after the one before it, and none of them
    // changed anything.
    for (const name of [
      'read_file',
      'list_files',
      'search_files',
      'search_code',
      'web_search',
      'web_fetch_markdown',
      'take_screenshot',
      'browser',
    ]) {
      expect(stepFlow(name), name).toBe('line');
    }
  });

  it('gives the working tools one slot to replace each other in', () => {
    for (const name of [
      'write_to_file',
      'replace_in_file',
      'execute_command',
      'update_plan',
      'new_task',
      'sessions',
      'run_skill',
    ]) {
      expect(stepFlow(name), name).toBe('slot');
    }
  });

  it('puts an unknown tool in the slot rather than the trail', () => {
    // The failure modes are not symmetric: a write shown as a line is noise,
    // a read that replaces the previous one erases the trail.
    expect(stepFlow('mcp.github.create_issue')).toBe('slot');
    expect(stepFlow('')).toBe('slot');
  });
});

describe('reasoning', () => {
  it('is not on the trail', () => {
    // It is the model working in place, and the ExploreGroup classifies it as
    // a slot step for that reason — on the trail it drew ABOVE the step it
    // led to.
    expect(stepFlow('update_plan')).toBe('slot');
  });
});
