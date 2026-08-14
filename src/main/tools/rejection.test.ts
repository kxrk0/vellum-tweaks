import { describe, it, expect } from 'vitest';
import { rejectionContent, editedApplyNote } from './types';

describe('rejectionContent', () => {
  it('returns the base message when no instruction is given', () => {
    expect(rejectionContent('User rejected the write.')).toBe('User rejected the write.');
    expect(rejectionContent('User rejected the write.', undefined)).toBe('User rejected the write.');
  });

  it('treats a whitespace-only instruction as absent', () => {
    expect(rejectionContent('User rejected the patch.', '   ')).toBe('User rejected the patch.');
  });

  it('appends the trimmed instruction with retry guidance', () => {
    const out = rejectionContent('User rejected the write.', '  use tabs, not spaces  ');
    expect(out).toContain('User rejected the write.');
    expect(out).toContain('"use tabs, not spaces"');
    expect(out).toContain('try again');
  });
});

describe('editedApplyNote', () => {
  it('is empty without an instruction so a clean apply stays quiet', () => {
    expect(editedApplyNote()).toBe('');
    expect(editedApplyNote('  ')).toBe('');
  });

  it('carries the reviewer account on its own paragraph', () => {
    expect(editedApplyNote(' applied 1 of 2 hunks ')).toBe('\n\napplied 1 of 2 hunks');
  });
});
