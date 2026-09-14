import { describe, it, expect } from 'vitest';
import { parseMcpConfig } from './parse-config';

describe('parseMcpConfig', () => {
  it('returns the array as-is for a well-formed config', () => {
    const raw = JSON.stringify([
      { name: 'fs', transport: 'stdio', command: 'mcp-fs', enabled: true },
    ]);
    const out = parseMcpConfig(raw);
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe('fs');
  });

  it('translates the Claude-Desktop {mcpServers} object form to the native array', () => {
    const raw = JSON.stringify({
      mcpServers: {
        fs: { command: 'mcp-fs', args: ['--root', '/x'], env: { TOKEN: 'abc' } },
        remote: { url: 'https://example.com/sse' },
        off: { command: 'x', disabled: true },
      },
    });
    const out = parseMcpConfig(raw);
    const fs = out.find((s) => s.name === 'fs')!;
    expect(fs).toMatchObject({
      name: 'fs',
      transport: 'stdio',
      command: 'mcp-fs',
      args: ['--root', '/x'],
      env: { TOKEN: 'abc' },
      enabled: true,
    });
    expect(out.find((s) => s.name === 'remote')).toMatchObject({
      name: 'remote',
      transport: 'sse',
      url: 'https://example.com/sse',
      enabled: true,
    });
    // Cursor-style disabled → enabled:false.
    expect(out.find((s) => s.name === 'off')?.enabled).toBe(false);
  });

  it('skips mcpServers entries with neither a command nor a url', () => {
    const raw = JSON.stringify({ mcpServers: { broken: { args: ['x'] }, ok: { command: 'c' } } });
    const out = parseMcpConfig(raw);
    expect(out.map((s) => s.name)).toEqual(['ok']);
  });

  it('drops non-string args/env rather than passing junk through', () => {
    const raw = JSON.stringify({
      mcpServers: { s: { command: 'c', args: ['a', 1, null], env: { K: 'v', N: 2 } } },
    });
    const s = parseMcpConfig(raw)[0]!;
    expect(s.args).toEqual(['a']); // non-strings filtered
    expect(s.env).toBeUndefined(); // a non-string value invalidates the whole env map
  });

  it('degrades to [] for a bare object, invalid JSON, and non-object JSON', () => {
    expect(parseMcpConfig('{}')).toEqual([]);
    expect(parseMcpConfig('not json')).toEqual([]);
    expect(parseMcpConfig('42')).toEqual([]);
    expect(parseMcpConfig('"a string"')).toEqual([]);
    expect(parseMcpConfig('')).toEqual([]);
  });

  it('accepts an empty array', () => {
    expect(parseMcpConfig('[]')).toEqual([]);
  });
});

describe('remote servers', () => {
  it('a bare url stays SSE — that is what the configs already in the wild mean', () => {
    const out = parseMcpConfig(
      JSON.stringify({ mcpServers: { remote: { url: 'https://example.com/sse' } } })
    );
    expect(out[0]).toMatchObject({ name: 'remote', transport: 'sse', url: 'https://example.com/sse' });
  });

  it('type: http selects Streamable HTTP, the transport hosted servers speak', () => {
    for (const type of ['http', 'streamable-http', 'streamableHttp']) {
      const out = parseMcpConfig(
        JSON.stringify({ mcpServers: { gh: { type, url: 'https://api.githubcopilot.com/mcp/' } } })
      );
      expect(out[0], type).toMatchObject({ transport: 'http' });
    }
  });

  it('keeps headers, which is where a hosted credential rides', () => {
    const out = parseMcpConfig(
      JSON.stringify({
        mcpServers: {
          gh: {
            type: 'http',
            url: 'https://api.githubcopilot.com/mcp/',
            headers: { Authorization: 'Bearer ${secret:github:token}' }
          }
        }
      })
    );
    expect(out[0]!.headers).toEqual({ Authorization: 'Bearer ${secret:github:token}' });
  });

  it('drops a headers block that is not all strings rather than half-applying it', () => {
    const out = parseMcpConfig(
      JSON.stringify({
        mcpServers: { gh: { type: 'http', url: 'https://x.test/mcp', headers: { A: 1 } } }
      })
    );
    expect(out[0]!.headers).toBeUndefined();
  });
});
