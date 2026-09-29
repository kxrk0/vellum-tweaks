// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { runnerProbeNotes } from './runner-check';
import type { RunnerProbe } from '@shared/types';

const probe = (over: Partial<RunnerProbe> = {}): RunnerProbe => ({
  version: '0.4.9',
  scope: 'full',
  fleet: true,
  root: '/srv/app',
  origin: 'git@github.com:o/r.git',
  sameRepository: true,
  ...over,
});

describe('what is wrong with a runner before it is saved', () => {
  it('is nothing for one that serves this project with the full token and a fleet', () => {
    expect(runnerProbeNotes(probe())).toEqual([]);
  });

  it('names another repository first, then the token, then the fleet', () => {
    const notes = runnerProbeNotes(probe({ sameRepository: false, origin: 'git@github.com:x/y.git', scope: 'read', fleet: false }));
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatch(/x\/y\.git/);
    expect(notes[1]).toMatch(/read-only/);
    expect(notes[2]).toMatch(/runs no tasks/);
  });

  it('says so when the repositories could not be compared, rather than calling them the same', () => {
    expect(runnerProbeNotes(probe({ sameRepository: null }))).toEqual([expect.stringMatching(/Could not compare/)]);
  });
});
