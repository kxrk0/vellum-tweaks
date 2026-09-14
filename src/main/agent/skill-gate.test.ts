import { describe, it, expect } from 'vitest';
import { gatingSkill, isGatedTool, gateRefusal } from './skill-gate';

const design = { id: 'vellum-design', paths: ['**/*.tsx', '**/*.css', '**/*.html'] };
const noPaths = { id: 'secure-commit', paths: undefined };

describe('skill gate', () => {
  it('gates only the tools where the work lands', () => {
    expect(isGatedTool('write_to_file')).toBe(true);
    expect(isGatedTool('replace_in_file')).toBe(true);
    expect(isGatedTool('read_file')).toBe(false);
    expect(isGatedTool('execute_command')).toBe(false);
  });

  it('names the skill that covers the file', () => {
    expect(gatingSkill([design], 'index.html', new Set())).toBe('vellum-design');
    expect(gatingSkill([design], 'src/components/Card.tsx', new Set())).toBe('vellum-design');
  });

  it('matches a windows path the same way', () => {
    expect(gatingSkill([design], 'src\\styles\\globals.css', new Set())).toBe('vellum-design');
  });

  it('says nothing about a file no skill claims', () => {
    expect(gatingSkill([design], 'src/main/agent/agent.ts', new Set())).toBeNull();
  });

  it('never gates on a skill that declares no paths', () => {
    // The declaration is the skill author opting in. Without one the skill is
    // offered and never enforced.
    expect(gatingSkill([noPaths], 'anything.ts', new Set())).toBeNull();
  });

  it('stays quiet once the skill has been asked for', () => {
    expect(gatingSkill([design], 'index.html', new Set(['vellum-design']))).toBeNull();
  });

  it('tells the model the file was not written and what to do next', () => {
    const text = gateRefusal('vellum-design', 'index.html');
    expect(text).toContain('Not written');
    expect(text).toContain('run_skill');
    expect(text).toContain('vellum-design');
    expect(text).toContain('index.html');
  });
});
