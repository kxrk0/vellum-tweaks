import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-memory-test' } }));

import { isSafeMemoryId, frontmatterValue } from './store';

describe('isSafeMemoryId — path-traversal gate', () => {
  it('accepts documented slug ids', () => {
    for (const id of ['package-manager', 'test_runner', 'next.config', 'a1', 'A-B_c.d']) {
      expect(isSafeMemoryId(id)).toBe(true);
    }
  });

  it('rejects path separators and traversal', () => {
    for (const id of [
      '../secret',
      '..\\secret',
      'a/b',
      'a\\b',
      '../../Users/oguz/.ssh/authorized_keys',
      '..',
      'a..b',
      '',
      'with space',
      'tab\tid'
    ]) {
      expect(isSafeMemoryId(id)).toBe(false);
    }
  });
});

describe('frontmatterValue — no quote corruption, newline-safe', () => {
  it('passes a quoted value through unchanged (the round-trip corruption fix)', () => {
    // The old escapeYaml turned this into `User said \"hi\"` which the custom
    // line parser read back WITH the backslashes.
    expect(frontmatterValue('User said "hi"')).toBe('User said "hi"');
  });

  it('collapses newlines so a value cannot break out of its line', () => {
    expect(frontmatterValue('line one\nline two')).toBe('line one line two');
    expect(frontmatterValue('crlf\r\nhere')).toBe('crlf here');
    // A frontmatter-injection attempt collapses to a single harmless line.
    expect(frontmatterValue('evil\n---\ninjected: true')).toBe('evil --- injected: true');
  });

  it('leaves a plain value untouched', () => {
    expect(frontmatterValue('Package manager is yarn')).toBe('Package manager is yarn');
  });
});
