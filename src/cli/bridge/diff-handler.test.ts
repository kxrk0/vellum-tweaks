import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { unattendedDiffDecision } from './diff-handler';

/**
 * Nobody answers a write on `vellum serve`. A runner's task once called
 * `write_to_file` and waited on a y/N prompt no one could see — found live, a
 * task still "running" four minutes after the model said it was creating the
 * file.
 */
describe('a write with nobody to approve it', () => {
  it('is applied, except in ask mode', () => {
    expect(unattendedDiffDecision('agent')).toBe('apply');
    expect(unattendedDiffDecision('debug')).toBe('apply');
    expect(unattendedDiffDecision('ask')).toBe('reject');
  });

  const source = (rel: string): string =>
    stripComments(fs.readFileSync(path.join(__dirname, rel), 'utf8'));

  it('is how the runner bridge answers', () => {
    const src = source('agent-bridge.ts');
    const at = src.indexOf('const diffQueue = {');
    expect(at, 'the diff queue moved').toBeGreaterThan(0);
    expect(src.slice(at, at + 300)).toMatch(/decision:\s*unattendedDiffDecision\(modeId\)/);
  });

  it('is how `vellum task` answers', () => {
    expect(source('../sub-commands/task.ts')).toMatch(/decision:\s*unattendedDiffDecision\(modeId\)/);
  });
});
