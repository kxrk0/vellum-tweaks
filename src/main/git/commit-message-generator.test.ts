import { describe, it, expect, vi } from 'vitest';
import {
  capDiff,
  DIFF_HALF,
  SYSTEM_PROMPT,
  generateCommitMessage,
  type CommitMessageDeps,
} from './commit-message-generator';

describe('capDiff', () => {
  it('returns input unchanged when smaller than 2 × DIFF_HALF', () => {
    const small = 'a'.repeat(100);
    expect(capDiff(small)).toBe(small);
  });

  it('returns input unchanged at exactly 2 × DIFF_HALF bytes', () => {
    const exact = 'x'.repeat(DIFF_HALF * 2);
    expect(capDiff(exact)).toBe(exact);
  });

  it('truncates and inserts a sentinel marker when over the limit', () => {
    // 20 KB → head 6 KB + truncation marker + tail 6 KB
    const big = 'A'.repeat(DIFF_HALF) + 'M'.repeat(DIFF_HALF) + 'Z'.repeat(DIFF_HALF + 100);
    const out = capDiff(big);
    expect(out).toContain('[...truncated middle...]');
    expect(out.startsWith('A')).toBe(true);
    expect(out.endsWith('Z')).toBe(true);
    // Should be roughly 12 KB plus the marker, not the original ~18 KB+.
    expect(out.length).toBeLessThan(big.length);
  });

  it('preserves both ends — first DIFF_HALF bytes and last DIFF_HALF bytes', () => {
    const head = 'HEAD-MARKER';
    const tail = 'TAIL-MARKER';
    const filler = '.'.repeat(DIFF_HALF * 3);
    const big = head + filler + tail;
    const out = capDiff(big);
    expect(out).toContain(head);
    expect(out).toContain(tail);
  });
});

describe('SYSTEM_PROMPT', () => {
  it('mentions Conventional Commit format', () => {
    expect(SYSTEM_PROMPT).toMatch(/Conventional Commit/i);
  });

  it('lists allowed commit types', () => {
    // The prompt names the allowed type set explicitly so the model doesn't
    // invent new ones. Regression-guard the list to keep this contract.
    for (const t of ['feat', 'fix', 'chore', 'refactor', 'docs', 'test', 'style', 'perf', 'ci', 'build']) {
      expect(SYSTEM_PROMPT).toContain(t);
    }
  });

  it('requires imperative mood', () => {
    expect(SYSTEM_PROMPT).toMatch(/imperative/i);
  });

  it('forbids preamble + code fences', () => {
    expect(SYSTEM_PROMPT).toMatch(/no preamble.*no fences/i);
  });
});

/* ── End-to-end generator with mocked deps ─────────────────────────── */

function makeFakeDeps(opts: {
  rawDiff?: string;
  responseChunks?: string[];
  workspaceRoot?: string | null;
  fast?: { provider: { stream: ReturnType<typeof vi.fn> }; model: string; apiKey: string } | null;
}): CommitMessageDeps {
  const rawDiff = opts.rawDiff ?? 'diff --git a/x b/x\n+ hello';
  const chunks = opts.responseChunks ?? ['feat(x): add hello'];

  const streamFn = vi.fn(async function* () {
    for (const text of chunks) {
      yield { type: 'text-delta', text };
    }
  });

  const fast = opts.fast === null
    ? null
    : opts.fast ?? { provider: { stream: streamFn }, model: 'fast-model', apiKey: 'sk-test' };

  // Distinguish "key not passed" (use default) from "key passed as null" (return null).
  const resolvedRoot = Object.prototype.hasOwnProperty.call(opts, 'workspaceRoot')
    ? opts.workspaceRoot
    : '/tmp/ws';

  return {
    workspace: { getRoot: () => resolvedRoot } as unknown as CommitMessageDeps['workspace'],
    gitService: {
      for: () => ({ diff: async () => rawDiff }),
    } as unknown as CommitMessageDeps['gitService'],
    summariser: async () => fast as CommitMessageDeps['summariser'] extends () => Promise<infer R> ? R : never,
  };
}

describe('generateCommitMessage', () => {
  it('throws when no workspace is open', async () => {
    const deps = makeFakeDeps({ workspaceRoot: null });
    await expect(generateCommitMessage(deps)).rejects.toThrow(/no workspace/i);
  });

  it('throws when nothing is staged', async () => {
    const deps = makeFakeDeps({ rawDiff: '   ' });
    await expect(generateCommitMessage(deps)).rejects.toThrow(/staged/i);
  });

  it('throws when summariser returns null', async () => {
    const deps = makeFakeDeps({ fast: null });
    await expect(generateCommitMessage(deps)).rejects.toThrow(/api key/i);
  });

  it('returns the joined text-delta output, trimmed', async () => {
    const deps = makeFakeDeps({
      responseChunks: ['  fix: ', 'patch the parser  '],
    });
    const out = await generateCommitMessage(deps);
    expect(out).toBe('fix: patch the parser');
  });

  it('strips surrounding markdown code fences when the model ignores instructions', async () => {
    const deps = makeFakeDeps({
      responseChunks: ['```\nfeat(x): foo\n```'],
    });
    const out = await generateCommitMessage(deps);
    expect(out).toBe('feat(x): foo');
  });

  it('throws when the model produces empty output', async () => {
    const deps = makeFakeDeps({ responseChunks: ['', '   '] });
    await expect(generateCommitMessage(deps)).rejects.toThrow(/empty/i);
  });
});
