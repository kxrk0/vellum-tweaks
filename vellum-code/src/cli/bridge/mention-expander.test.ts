import { describe, it, expect, vi } from 'vitest';
import { expandMentions } from './mention-expander';

function workspaceStub(files: Record<string, string>): {
  readFile: (rel: string) => Promise<string>;
  resolvePath: (rel: string) => string;
} {
  return {
    readFile: async (rel: string) => {
      const content = files[rel];
      if (content === undefined) throw new Error(`not found: ${rel}`);
      return content;
    },
    resolvePath: (rel: string) => `/workspace/${rel}`,
  };
}

describe('mention-expander', () => {
  it('leaves text without mentions untouched', async () => {
    const ws = workspaceStub({});
    const out = await expandMentions('hello world', ws);
    expect(out.payload).toBe('hello world');
    expect(out.traversalRejections).toEqual([]);
  });

  it('expands a single mention into an [Attached files] preamble', async () => {
    const ws = workspaceStub({ 'src/foo.ts': 'export const x = 1;' });
    const out = await expandMentions('explain @src/foo.ts please', ws);
    expect(out.payload).toContain('[Attached files]');
    expect(out.payload).toContain('--- src/foo.ts ---');
    expect(out.payload).toContain('export const x = 1;');
    expect(out.payload).toContain('[Message]');
    expect(out.payload).toContain('explain @src/foo.ts please');
  });

  it('deduplicates repeated mentions', async () => {
    const ws = workspaceStub({ 'a.ts': 'A' });
    const readSpy = vi.spyOn(ws, 'readFile');
    const out = await expandMentions('@a.ts vs @a.ts', ws);
    expect(readSpy).toHaveBeenCalledTimes(1);
    expect((out.payload.match(/--- a.ts ---/g) ?? []).length).toBe(1);
  });

  it('skips unresolvable mentions silently', async () => {
    const ws = workspaceStub({ 'present.ts': 'hi' });
    const out = await expandMentions('@missing.ts and @present.ts', ws);
    expect(out.payload).toContain('[Attached files]');
    expect(out.payload).toContain('--- present.ts ---');
    expect(out.payload).not.toContain('--- missing.ts ---');
    expect(out.payload).toContain('@missing.ts and @present.ts');
  });

  it('truncates files larger than the cap', async () => {
    const big = 'x'.repeat(70_000);
    const ws = workspaceStub({ 'big.txt': big });
    const out = await expandMentions('@big.txt', ws);
    expect(out.payload).toContain('bytes truncated');
    expect(out.payload.length).toBeLessThan(big.length + 1000);
  });

  it('reports traversal rejections from resolvePath', async () => {
    const ws = {
      readFile: async () => 'never reached',
      resolvePath: (rel: string) => {
        if (rel.includes('..')) throw new Error('outside workspace traversal');
        return `/workspace/${rel}`;
      },
    };
    const out = await expandMentions('@../etc/passwd hey', ws);
    expect(out.traversalRejections).toContain('../etc/passwd');
    expect(out.payload).toBe('@../etc/passwd hey');
  });
});
