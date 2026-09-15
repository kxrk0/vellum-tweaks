import { describe, it, expect } from 'vitest';
import { enrichWithPaths, pathsIn } from './enrich';

const IPC_RULE = [
  '**A new IPC call touches four files, and type-check catches none of them.**',
  'The constant in `src/shared/ipc-channels.ts`, the handler in `src/main/ipc/`,',
  'the bridge in `src/preload/index.ts`, and the hand-written signature in',
  '`src/renderer/src/lib/host.ts`. Miss the last and the call fails at runtime.',
];

describe('pathsIn', () => {
  it('reads backticked paths out of prose', () => {
    expect(pathsIn(IPC_RULE.join('\n'))).toEqual([
      'src/shared/ipc-channels.ts',
      'src/main/ipc/',
      'src/preload/index.ts',
      'src/renderer/src/lib/host.ts',
    ]);
  });

  it('does not invent a path out of an ordinary phrase', () => {
    expect(pathsIn('the model reads the file and then answers the user')).toEqual([]);
  });

  it('reads a bare path with a source extension', () => {
    expect(pathsIn('see src/main/agent/agent.ts for the loop')).toEqual(['src/main/agent/agent.ts']);
  });
});

describe('enrichWithPaths', () => {
  it('appends the files the rule names and the claim dropped', () => {
    const claim = 'A new IPC channel must be defined in ipc-channels.ts before it is used.';
    const out = enrichWithPaths(claim, IPC_RULE, 1);
    expect(out).toContain('src/renderer/src/lib/host.ts');
    expect(out).toContain('src/preload/index.ts');
  });

  it('leaves a claim alone when it already names everything', () => {
    const claim =
      'A new IPC call touches src/shared/ipc-channels.ts, src/main/ipc/, src/preload/index.ts and src/renderer/src/lib/host.ts.';
    expect(enrichWithPaths(claim, IPC_RULE, 1)).toBe(claim);
  });

  it('counts a basename mention as naming the path', () => {
    const claim = 'Mirror the method in preload/index.ts and in host.ts.';
    const out = enrichWithPaths(claim, IPC_RULE, 1);
    expect(out).not.toContain('src/renderer/src/lib/host.ts');
    expect(out).not.toContain('src/preload/index.ts');
  });

  it('is bounded — a claim is not a file index', () => {
    const many = ['a `one/a.ts` `two/b.ts` `three/c.ts` `four/d.ts` `five/e.ts` `six/f.ts`'];
    const out = enrichWithPaths('Some rule.', many, 1);
    expect(out.match(/\.ts/g)).toHaveLength(4);
  });

  it('adds nothing when the rule names no files', () => {
    const claim = 'Auto-compaction fires at 75% context fill.';
    expect(enrichWithPaths(claim, ['Compaction fires when the window is 75% full.'], 1)).toBe(claim);
  });

  it('reads only the lines the rule occupies, not the whole file', () => {
    const lines = ['the rule line', 'x', 'y', 'z', 'w', 'far away `src/unrelated/file.ts`'];
    expect(enrichWithPaths('The rule.', lines, 1)).toBe('The rule.');
  });
});
