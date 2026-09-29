// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { releaseHighlights } from './release-highlights';

// The shape generate-changelog.mjs writes, as it reached the v0.4.4 feed.
const NOTES = [
  '335 changes, most of them in cli and hooks.',
  '',
  '**Fleet.** Done-when commands, run by the harness when a task finishes. Five more changes here.',
  '',
  '_248 smaller changes across tools, eval and browser; 50 internal changes._',
  '',
  '### Everything in this release',
  '',
  '- **fleet**: done-when commands, run by the harness when a task finishes',
  '- **hub**: "Needs you" lists what waits on the user across chats and tasks',
  '- **fleet**: fix a pull request\'s red CI from its failing job logs',
  '- **fleet**: /attempts runs one brief in parallel worktrees and keeps one',
  '- **changes**: the noted hunk\'s focus ring still carried the global halo',
].join('\n');

describe('releaseHighlights', () => {
  it('reads the head of the exhaustive list, the newest first leading', () => {
    expect(releaseHighlights(NOTES)).toEqual([
      { kind: 'core', label: 'Done-when commands, run by the harness when a task finishes' },
      { kind: 'change', label: '"Needs you" lists what waits on the user across chats and tasks' },
      { kind: 'change', label: "Fix a pull request's red CI from its failing job logs" },
      { kind: 'change', label: '/attempts runs one brief in parallel worktrees and keeps one' },
    ]);
  });

  it('invents nothing: no notes, or notes without the list, give no rows', () => {
    expect(releaseHighlights(undefined)).toEqual([]);
    expect(releaseHighlights('**Fleet.** Something happened.')).toEqual([]);
  });

  it('keeps an item with no area, and drops code ticks', () => {
    expect(releaseHighlights('### Everything in this release\n\n- the `read_file` window grew')).toEqual([
      { kind: 'core', label: 'The read_file window grew' },
    ]);
  });
});
