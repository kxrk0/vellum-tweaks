import { describe, it, expect } from 'vitest';
import { MCP_CATALOG, catalogEntry, entryToServerConfig } from './catalog';

describe('MCP catalog', () => {
  it('ships GitHub as a hosted server — nothing for the user to install first', () => {
    const github = catalogEntry('github');
    expect(github).toBeTruthy();
    expect(github!.command).toBe('http');
    expect(github!.args[0]).toMatch(/^https:\/\//);
  });

  it('every entry names its publisher and a homepage, so an unofficial one cannot pose as official', () => {
    for (const entry of MCP_CATALOG) {
      expect(entry.publisher.length, entry.id).toBeGreaterThan(0);
      expect(entry.homepage, entry.id).toMatch(/^https:\/\//);
    }
  });

  it('writes the secret as a placeholder, never the secret itself', () => {
    const config = entryToServerConfig(catalogEntry('github')!);
    expect(config.headers?.Authorization).toBe('Bearer ${secret:github:token}');
    // The whole point: this object is serialised into .vellum/mcp.json, which
    // is a file inside the repository.
    expect(JSON.stringify(config)).not.toMatch(/gh[pousr]_|github_pat_/);
  });

  it('an entry with no secret produces no headers block at all', () => {
    const config = entryToServerConfig({
      id: 'x',
      name: 'X',
      description: '',
      publisher: 'X',
      homepage: 'https://example.com',
      command: 'http',
      args: ['https://example.com/mcp'],
      tags: []
    });
    expect(config.headers).toBeUndefined();
    expect(config.transport).toBe('http');
  });

  it('a stdio entry carries its placeholder in env and keeps its args', () => {
    const config = entryToServerConfig({
      id: 'y',
      name: 'Y',
      description: '',
      publisher: 'Y',
      homepage: 'https://example.com',
      command: 'npx',
      args: ['-y', 'some-server'],
      secretEnv: { SOME_TOKEN: 'some:key' },
      tags: []
    });
    expect(config.transport).toBe('stdio');
    expect(config.command).toBe('npx');
    expect(config.args).toEqual(['-y', 'some-server']);
    expect(config.env).toEqual({ SOME_TOKEN: '${secret:some:key}' });
  });
});
