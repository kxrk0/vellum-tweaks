import { describe, it, expect } from 'vitest';
import { splitTaskList } from './composer-parts';

describe('splitTaskList', () => {
  it('splits when every line is a dash item', () => {
    expect(splitTaskList('- fix login\n- add tests')).toEqual(['fix login', 'add tests']);
  });

  it('handles numbered lists with . and )', () => {
    expect(splitTaskList('1. first\n2) second\n3. third')).toEqual(['first', 'second', 'third']);
  });

  it('strips checkbox markers', () => {
    expect(splitTaskList('- [ ] open item\n- [x] done item')).toEqual(['open item', 'done item']);
  });

  it('returns null for a single bullet', () => {
    expect(splitTaskList('- just one thing')).toBeNull();
  });

  it('returns null when any line is not a list item', () => {
    expect(splitTaskList('- item one\nplain prose line\n- item two')).toBeNull();
  });

  it('returns null for ordinary prose', () => {
    expect(splitTaskList('fix the login flow and add tests')).toBeNull();
  });

  it('ignores blank lines between items', () => {
    expect(splitTaskList('- a\n\n- b')).toEqual(['a', 'b']);
  });
});
