import { describe, it, expect, beforeEach } from 'vitest';
import { getRecentWorkspaces, pushRecentWorkspace, removeRecentWorkspace } from './recent-workspaces';

describe('recent-workspaces', () => {
  beforeEach(() => { localStorage.clear(); });

  it('starts empty', () => {
    expect(getRecentWorkspaces()).toEqual([]);
  });

  it('pushes and dedupes by path', () => {
    pushRecentWorkspace('/a');
    pushRecentWorkspace('/b');
    pushRecentWorkspace('/a');
    const all = getRecentWorkspaces();
    expect(all).toHaveLength(2);
    expect(all[0]?.path).toBe('/a'); // most recent first
  });

  it('caps at 8 entries', () => {
    for (let i = 0; i < 12; i++) pushRecentWorkspace(`/p${i}`);
    expect(getRecentWorkspaces()).toHaveLength(8);
  });

  it('removes a path', () => {
    pushRecentWorkspace('/a');
    pushRecentWorkspace('/b');
    removeRecentWorkspace('/a');
    expect(getRecentWorkspaces().map((w) => w.path)).toEqual(['/b']);
  });
});
