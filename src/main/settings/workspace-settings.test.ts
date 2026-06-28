import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import { WorkspaceSettingsLoader } from './workspace-settings';

describe('WorkspaceSettingsLoader', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns empty object when settings file is missing', async () => {
    vi.spyOn(fs, 'readFile').mockRejectedValue(new Error('ENOENT'));
    const loader = new WorkspaceSettingsLoader();
    expect(await loader.load('/nope')).toEqual({});
  });

  it('parses valid JSON', async () => {
    vi.spyOn(fs, 'readFile').mockResolvedValue(JSON.stringify({ defaultModel: 'claude-opus-4-7' }));
    const loader = new WorkspaceSettingsLoader();
    const s = await loader.load('/ok');
    expect(s.defaultModel).toBe('claude-opus-4-7');
  });

  it('caches per workspace path', async () => {
    const spy = vi.spyOn(fs, 'readFile').mockResolvedValue('{}');
    const loader = new WorkspaceSettingsLoader();
    await loader.load('/cached');
    await loader.load('/cached');
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
