import { describe, it, expect } from 'vitest';
import { GithubService, ghErrorMessage } from './github';

const service = new GithubService({ env: async () => ({}) });

describe('ghErrorMessage', () => {
  it('reports a missing binary as a missing binary, not as a failed command', () => {
    expect(ghErrorMessage({ code: 'ENOENT', message: 'spawn gh ENOENT' })).toMatch(/not installed/);
  });

  it('prefers stderr, which is where gh says what actually went wrong', () => {
    const err = {
      message: 'Command failed: gh repo create',
      stderr: 'GraphQL: Name already exists on this account (createRepository)'
    };
    expect(ghErrorMessage(err)).toMatch(/Name already exists/);
    expect(ghErrorMessage(err)).not.toMatch(/Command failed/);
  });

  it('falls back to the message when there is no stderr at all', () => {
    expect(ghErrorMessage({ message: 'timed out' })).toBe('timed out');
    expect(ghErrorMessage({})).toMatch(/no output/);
  });
});

describe('input validation', () => {
  it('refuses a repo reference that is not owner/name before shelling out', async () => {
    await expect(service.clone('not-a-repo', '/tmp')).rejects.toThrow(/owner\/repo/);
    await expect(service.clone('a/b; rm -rf /', '/tmp')).rejects.toThrow(/owner\/repo/);
  });

  it('refuses a repository name GitHub would reject', async () => {
    await expect(service.publish('/tmp/x', { name: 'has spaces', private: true })).rejects.toThrow(
      /repository name/
    );
  });
});
