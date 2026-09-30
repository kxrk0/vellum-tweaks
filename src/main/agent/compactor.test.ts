import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Compactor, splitPriorSummary, autoCompactRatioFor, type CompactDeps } from './compactor';
import { COMPACTION_MARKER, buildCompactionPrompt } from './prompts/tasks';
import { MODES } from './modes';
import { FileStateTracker } from './file-state-tracker';
import type { Agent } from './agent';
import type { Provider, StreamChunk } from '../providers/types';
import type { BrowserWindow } from 'electron';
import type { HookManager } from '../hooks/manager';
import type { WorkspaceService } from '../workspace/service';

// ---------------------------------------------------------------------------
// Stream helper — identical shape to agent.test.ts lines 17-23.
// ---------------------------------------------------------------------------

function streamFrom(chunks: StreamChunk[]): AsyncIterable<StreamChunk> {
  return {
    async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
      for (const c of chunks) yield c;
    },
  };
}

// ---------------------------------------------------------------------------
// Shared stubs
// ---------------------------------------------------------------------------

const mainWindowStub = {
  isDestroyed: vi.fn(() => false),
  webContents: { send: vi.fn() },
} as unknown as BrowserWindow;

const workspaceStub = {
  getRoot: () => null,
} as unknown as WorkspaceService;

const modeFn = () => MODES.agent;

type HistoryRef = { current: Array<{ role: 'user' | 'assistant'; content: string }> };

function makeAgent(historyRef: HistoryRef): Agent {
  return {
    getHistory: vi.fn(() => historyRef.current),
    replaceHistory: vi.fn((h) => {
      historyRef.current = h;
    }),
    getContextWindow: vi.fn(() => 200_000),
    getProviderId: vi.fn(() => 'anthropic'),
    getModelId: vi.fn(() => 'claude-opus-4-5'),
    forgetSkill: vi.fn(),
  } as unknown as Agent;
}

function makeFastProvider(chunks: StreamChunk[] = []): Provider {
  return {
    id: 'anthropic',
    displayName: 'fast',
    models: [],
    stream: vi.fn((_req, _key) =>
      streamFrom(
        chunks.length > 0
          ? chunks
          : [
              { type: 'message-start' },
              { type: 'text-delta', text: '<SUMMARY>' },
              {
                type: 'message-stop',
                stopReason: 'end_turn',
                usage: { inputTokens: 0, outputTokens: 0 },
              },
            ],
      ),
    ),
  } as unknown as Provider;
}

function makeDeps(
  historyRef: HistoryRef,
  overrides: Partial<CompactDeps> & { summariserProvider?: Provider } = {},
): CompactDeps {
  const { summariserProvider, ...rest } = overrides;
  const provider = summariserProvider ?? makeFastProvider();
  return {
    agent: makeAgent(historyRef),
    summariser: async () => ({
      provider,
      model: 'claude-opus-4-5',
      apiKey: 'test-key',
    }),
    mainWindow: mainWindowStub,
    mode: modeFn,
    workspace: workspaceStub,
    ...rest,
  };
}

/** Build a simple history of `n` messages alternating user/assistant. */
function buildHistory(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `message ${i + 1}`,
  }));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Compactor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // Test 1 — shouldAutoCompact() returns false on a small history.
  it('shouldAutoCompact() returns false on a small history', () => {
    const historyRef: HistoryRef = {
      current: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi' },
      ],
    };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    expect(compactor.shouldAutoCompact()).toBe(false);
  });

  // Test 2 — compact() short-circuits on history ≤ PRESERVE_RECENT_TURNS + 2 (= 10).
  it('compact() short-circuits on a small history without calling replaceHistory', async () => {
    // PRESERVE_RECENT_TURNS = 8; threshold is history.length <= 10.
    // Use exactly 10 messages to hit the boundary.
    const historyRef: HistoryRef = { current: buildHistory(10) };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    const result = await compactor.compact({ reason: 'manual' });

    // replaceHistory must NOT be called.
    expect(deps.agent.replaceHistory).not.toHaveBeenCalled();
    // Result shape: afterTokens equals beforeTokens; summary is empty string.
    expect(result.afterTokens).toBe(result.beforeTokens);
    expect(result.summary).toBe('');
    expect(result.preservedTurns).toBe(10);
    expect(typeof result.durationMs).toBe('number');
  });

  // Test 3 — compact() runs summarisation on a history of 14 messages.
  it('compact() summarises middle block and rebuilds history for 14-message input', async () => {
    // head(2) + middle(4) + tail(8) = 14
    const historyRef: HistoryRef = { current: buildHistory(14) };
    const fastProvider = makeFastProvider();
    const deps = makeDeps(historyRef, { summariserProvider: fastProvider });
    const compactor = new Compactor(deps);

    const result = await compactor.compact({ reason: 'manual' });

    // fastProvider.stream called exactly once.
    expect(fastProvider.stream).toHaveBeenCalledTimes(1);

    // replaceHistory called once.
    expect(deps.agent.replaceHistory).toHaveBeenCalledTimes(1);

    // New history: 2 head + 1 synthetic summary + 8 tail = 11.
    const newHistory = (deps.agent.replaceHistory as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as Array<{ role: string; content: string }>;
    expect(newHistory).toHaveLength(11);

    // The synthetic summary message at index 2 (after the 2 head messages).
    const summaryMsg = newHistory[2]!;
    expect(summaryMsg.role).toBe('user');
    expect(summaryMsg.content).toMatch(
      /^\[Compacted summary of earlier conversation, replacing 4 turns\]/,
    );

    // The streamed summary text is embedded in the content.
    expect(summaryMsg.content).toContain('<SUMMARY>');

    // result.summary reflects what the provider streamed.
    expect(result.summary).toBe('<SUMMARY>');
  });

  // Test — recent read_file pairs are pulled out of the middle and
  // re-inserted verbatim after the summary. Without this the model
  // re-reads the same file on the very next turn, doubling the cost.
  it('compact() protects recently-read file pairs from summarisation', async () => {
    // Build a 14-message history. The pair at index 4 (assistant) + 5
    // (user, tool_result) is a `read_file` on a path the tracker says
    // was touched 1 minute ago — well inside RECENT_READ_PROTECTION_MS.
    // The pair at index 6 + 7 is `read_file` on a path touched 6 hours
    // ago — past the cutoff, so it gets summarised.
    const recent = '/repo/recent.ts';
    const stale = '/repo/stale.ts';

    // 18 messages — head [0..1], middle [2..9], tail [10..17].
    // Both read-file pairs sit inside middle so the protected-vs-stale
    // distinction is meaningful (a pair in tail would survive trivially
    // because tail is always preserved).
    const history: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
      // Head — first two turns frame the request.
      { role: 'user', content: 'do work' },
      { role: 'assistant', content: 'plan' },
      // Middle (8 messages, indices 2..9):
      { role: 'user', content: 'context A' },
      { role: 'assistant', content: 'midwork' },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu_recent', name: 'read_file', input: { path: recent } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu_recent', content: 'export const x = 1;' },
        ],
      },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu_stale', name: 'read_file', input: { path: stale } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'tu_stale', content: 'export const y = 2;' },
        ],
      },
      { role: 'user', content: 'more context' },
      { role: 'assistant', content: 'more work' },
      // Tail (8 messages, indices 10..17) — always preserved verbatim.
      ...Array.from({ length: 8 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `tail ${i + 1}`,
      })),
    ];

    const historyRef: HistoryRef = { current: history };

    // Tracker — recent path touched now, stale path touched 6h ago.
    const tracker = new FileStateTracker();
    tracker.recordRead(recent, 'export const x = 1;');
    // Force stale path's lastTouched into the past.
    tracker.recordRead(stale, 'export const y = 2;');
    const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
    // @ts-expect-error — reach into the private map to backdate the timestamp.
    tracker.snapshots.get(stale)!.readAt = sixHoursAgo;

    const deps = makeDeps(historyRef, { fileStateTracker: tracker });
    const compactor = new Compactor(deps);

    await compactor.compact({ reason: 'manual' });

    const newHistory = (deps.agent.replaceHistory as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as Array<{ role: string; content: unknown }>;

    // Find the protected pair — assistant message with tool_use:read_file
    // for `recent` MUST still exist verbatim in the new history.
    const protectedUse = newHistory.find(
      (m) =>
        m.role === 'assistant' &&
        Array.isArray(m.content) &&
        (m.content as Array<{ type: string; name?: string; input?: Record<string, unknown> }>).some(
          (b) =>
            b.type === 'tool_use' &&
            b.name === 'read_file' &&
            (b.input as Record<string, unknown>)['path'] === recent
        )
    );
    expect(protectedUse).toBeDefined();

    // The stale read_file pair MUST NOT survive — the path-stale check
    // pushed it into the summarised slice.
    const staleUse = newHistory.find(
      (m) =>
        m.role === 'assistant' &&
        Array.isArray(m.content) &&
        (m.content as Array<{ type: string; name?: string; input?: Record<string, unknown> }>).some(
          (b) =>
            b.type === 'tool_use' &&
            b.name === 'read_file' &&
            (b.input as Record<string, unknown>)['path'] === stale
        )
    );
    expect(staleUse).toBeUndefined();
  });

  // Regression — compaction must never sever a tool_use/tool_result pair at
  // a segment boundary, or the next provider request 400s and the session
  // becomes permanently unsendable.
  it('compact() never orphans a tool_use/tool_result pair across boundaries', async () => {
    // 16 messages. Default cuts: headEnd=2, tailStart=8.
    //   idx1 assistant tool_use A, idx2 user tool_result A  → head boundary splits A
    //   idx7 assistant tool_use B, idx8 user tool_result B  → tail boundary splits B
    const history: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
      { role: 'user', content: 'task' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'A', name: 'read_file', input: { path: 'a.ts' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'A', content: 'x' }] },
      { role: 'assistant', content: 'mid 1' },
      { role: 'user', content: 'mid 2' },
      { role: 'assistant', content: 'mid 3' },
      { role: 'user', content: 'mid 4' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'B', name: 'list_files', input: { path: 'src' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'B', content: 'y' }] },
      ...Array.from({ length: 7 }, (_, i) => ({
        role: (i % 2 === 0 ? 'assistant' : 'user') as 'user' | 'assistant',
        content: `tail ${i + 1}`,
      })),
    ];
    const historyRef: HistoryRef = { current: history };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    await compactor.compact({ reason: 'manual' });

    const newHistory = (deps.agent.replaceHistory as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as Array<{ role: string; content: unknown }>;

    const useIds = new Set<string>();
    const resultIds = new Set<string>();
    for (const m of newHistory) {
      if (!Array.isArray(m.content)) continue;
      for (const b of m.content as Array<{ type: string; id?: string; tool_use_id?: string }>) {
        if (b.type === 'tool_use' && b.id) useIds.add(b.id);
        if (b.type === 'tool_result' && b.tool_use_id) resultIds.add(b.tool_use_id);
      }
    }
    // Every surviving tool_use has its result and vice-versa — no orphans.
    expect([...useIds].sort()).toEqual([...resultIds].sort());
    // Both pairs survived (head pair A kept verbatim, tail pair B pulled into tail).
    expect(useIds.has('A')).toBe(true);
    expect(useIds.has('B')).toBe(true);
  });

  // Test 4 — compact() rejects concurrent invocations.
  it('compact() throws on concurrent invocation', async () => {
    const historyRef: HistoryRef = { current: buildHistory(14) };

    // Slow provider: stream does not yield until released.
    let releaseFn: (() => void) | undefined;
    const slowProvider = {
      id: 'anthropic',
      displayName: 'slow',
      models: [],
      stream: vi.fn(
        () =>
          ({
            async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
              yield { type: 'message-start' };
              await new Promise<void>((resolve) => {
                releaseFn = resolve;
              });
              yield { type: 'text-delta', text: 'summary' };
              yield {
                type: 'message-stop',
                stopReason: 'end_turn',
                usage: { inputTokens: 0, outputTokens: 0 },
              };
            },
          }) as AsyncIterable<StreamChunk>,
      ),
    } as unknown as Provider;

    const deps = makeDeps(historyRef, { summariserProvider: slowProvider });
    const compactor = new Compactor(deps);

    // Start the first call — it will hang inside the slow stream.
    const first = compactor.compact({ reason: 'manual' });

    // The second call must throw synchronously (before any await).
    await expect(compactor.compact({ reason: 'manual' })).rejects.toThrow(
      'A compaction pass is already in flight.',
    );

    // Unblock the first call so it can complete cleanly. The slow stream only
    // assigns releaseFn once summarise() pulls its SECOND chunk; streamWithRetry
    // adds an await hop, so that can land a few microtasks after the rejection
    // above — wait for it to arm rather than racing it.
    while (!releaseFn) await Promise.resolve();
    releaseFn();
    await first;
  });

  // Test 5 — PreCompact and PostCompact hooks fire in order.
  it('compact() fires PreCompact then PostCompact hooks exactly once each', async () => {
    const historyRef: HistoryRef = { current: buildHistory(14) };
    const firedEvents: string[] = [];
    const hooks = {
      fire: vi.fn(async (event: string) => {
        firedEvents.push(event);
        return null;
      }),
    } as unknown as HookManager;

    const deps = makeDeps(historyRef, { hooks });
    const compactor = new Compactor(deps);

    const result = await compactor.compact({ reason: 'manual' });

    // Both hooks fired exactly once.
    const preFires = (hooks.fire as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => c[0] === 'PreCompact',
    );
    const postFires = (hooks.fire as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c) => c[0] === 'PostCompact',
    );
    expect(preFires).toHaveLength(1);
    expect(postFires).toHaveLength(1);

    // PreCompact payload carries reason.
    expect(preFires[0]![1]).toMatchObject({ reason: 'manual' });

    // PostCompact payload carries result.
    expect(postFires[0]![1]).toMatchObject({ result });

    // Order: Pre before Post.
    const preIdx = firedEvents.indexOf('PreCompact');
    const postIdx = firedEvents.indexOf('PostCompact');
    expect(preIdx).toBeLessThan(postIdx);
  });

  // Test 6 — shouldAutoCompact() returns false while a compact is in-flight.
  it('shouldAutoCompact() returns false while a compact is in-flight', async () => {
    // Give a history large enough that shouldAutoCompact would normally be true.
    // Use a tiny context window so fewer messages suffice.
    const bigHistory = Array.from({ length: 14 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: 'x'.repeat(1000),
    }));

    // We use an external promise to pause the stream at the right moment.
    // The generator will be entered on the first `for await` iteration inside
    // summarise(), which happens after compact() has set this.compacting = true.
    let releaseFn: (() => void) | undefined;
    const pausePromise = new Promise<void>((resolve) => {
      releaseFn = resolve;
    });

    const slowProvider = {
      id: 'anthropic',
      displayName: 'slow',
      models: [],
      stream: vi.fn(
        () =>
          ({
            async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
              yield { type: 'message-start' };
              await pausePromise;
              yield { type: 'text-delta', text: 'ok' };
              yield {
                type: 'message-stop',
                stopReason: 'end_turn',
                usage: { inputTokens: 0, outputTokens: 0 },
              };
            },
          }) as AsyncIterable<StreamChunk>,
      ),
    } as unknown as Provider;

    // Small context window so history tokens cross the 0.75 threshold.
    const historyRef: HistoryRef = { current: bigHistory };
    const fakeAgent = {
      getHistory: vi.fn(() => historyRef.current),
      replaceHistory: vi.fn((h) => {
        historyRef.current = h;
      }),
      getContextWindow: vi.fn(() => 1_000), // very small window
      getProviderId: vi.fn(() => 'anthropic'),
      getModelId: vi.fn(() => 'claude-opus-4-5'),
    } as unknown as Agent;

    const deps: CompactDeps = {
      agent: fakeAgent,
      summariser: async () => ({
        provider: slowProvider,
        model: 'claude-opus-4-5',
        apiKey: 'test',
      }),
      mainWindow: mainWindowStub,
      mode: modeFn,
      workspace: workspaceStub,
    };

    const compactor = new Compactor(deps);

    // Before starting: shouldAutoCompact should be true (tokens >> 0.75 * 1000).
    expect(compactor.shouldAutoCompact()).toBe(true);

    // Start the long-running compact. Don't await — it hangs until we release.
    const compactPromise = compactor.compact({ reason: 'auto' });

    // Yield once to the microtask queue so the compaction loop sets
    // this.compacting = true before we interrogate shouldAutoCompact().
    await Promise.resolve();

    // While in-flight, shouldAutoCompact() must return false.
    expect(compactor.shouldAutoCompact()).toBe(false);

    // Unblock the stream so the test can clean up.
    releaseFn!();
    await compactPromise;
  });

  // Test 7 — setSectionMuted() persists across buildBreakdown() calls.
  it('setSectionMuted() makes the section appear as muted in buildBreakdown()', () => {
    const historyRef: HistoryRef = { current: [] };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    compactor.setSectionMuted('system', true);

    const breakdown = compactor.buildBreakdown();
    const systemSection = breakdown.sections.find((s) => s.id === 'system');
    expect(systemSection).toBeDefined();
    expect(systemSection!.muted).toBe(true);
  });

  // Test 8 — buildBreakdown() returns a coherent shape.
  it('buildBreakdown() returns a well-formed ContextBreakdown', () => {
    const historyRef: HistoryRef = { current: [] };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    const breakdown = compactor.buildBreakdown();

    expect(typeof breakdown.current).toBe('number');
    expect(breakdown.current).toBeGreaterThanOrEqual(0);
    expect(breakdown.max).toBe(200_000);
    expect(breakdown.provider).toBe('anthropic');
    expect(breakdown.model).toBe('claude-opus-4-5');
    expect(breakdown.autoCompactAt).toBe(0.75);
    expect(breakdown.compacting).toBe(false);

    // Required section ids must be present.
    const sectionIds = breakdown.sections.map((s) => s.id);
    for (const required of ['system', 'claudemd', 'files', 'tools']) {
      expect(sectionIds).toContain(required);
    }

    expect(Array.isArray(breakdown.sections)).toBe(true);
  });
});

describe('splitPriorSummary — a summary must not be summarised again', () => {
  const summaryMessage = (body: string) => ({
    role: 'user' as const,
    content: `${COMPACTION_MARKER}, replacing 12 turns]\n\n${body}`,
  });

  it('lifts a previous summary out of the transcript', () => {
    const { prior, rest } = splitPriorSummary([
      { role: 'user', content: 'original request' },
      summaryMessage('**Goal** — ship the parser'),
      { role: 'assistant', content: 'ok' },
    ]);
    expect(prior).toBe('**Goal** — ship the parser');
    expect(rest).toHaveLength(2);
    expect(rest.some((m) => String(m.content).includes(COMPACTION_MARKER))).toBe(false);
  });

  it('returns null when there is no previous summary', () => {
    const messages = [{ role: 'user' as const, content: 'hi' }];
    const { prior, rest } = splitPriorSummary(messages);
    expect(prior).toBeNull();
    expect(rest).toEqual(messages);
  });

  it('joins several summaries rather than dropping any', () => {
    // Only happens if a pass was interrupted, but losing one would be silent.
    const { prior } = splitPriorSummary([summaryMessage('first'), summaryMessage('second')]);
    expect(prior).toBe('first\n\nsecond');
  });

  it('ignores a message that merely mentions the marker mid-text', () => {
    const { prior, rest } = splitPriorSummary([
      { role: 'user', content: `look at this: ${COMPACTION_MARKER}]` },
    ]);
    expect(prior).toBeNull();
    expect(rest).toHaveLength(1);
  });

  it('leaves block-content messages alone', () => {
    const blocks = [{ role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 't', content: 'x' }] }];
    const { prior, rest } = splitPriorSummary(blocks as never);
    expect(prior).toBeNull();
    expect(rest).toHaveLength(1);
  });
});

describe('buildCompactionPrompt — carrying a summary forward', () => {
  it('states that the previous summary is discarded', () => {
    const prompt = buildCompactionPrompt('…turns…', undefined, '**Goal** — ship the parser');
    expect(prompt).toContain('<previous-summary>');
    expect(prompt).toContain('**Goal** — ship the parser');
    // Without this the model treats it as background and lets it decay.
    expect(prompt).toContain('DISCARDED');
    expect(prompt).toContain('the transcript wins');
  });

  it('says nothing about a previous summary on the first pass', () => {
    const prompt = buildCompactionPrompt('…turns…');
    expect(prompt).not.toContain('previous-summary');
    expect(prompt).not.toContain('DISCARDED');
  });

  it('keeps the transcript delimited so the two cannot blur', () => {
    const prompt = buildCompactionPrompt('THE TURNS', undefined, 'THE SUMMARY');
    expect(prompt.indexOf('THE SUMMARY')).toBeLessThan(prompt.indexOf('THE TURNS'));
    expect(prompt).toContain('<transcript>');
  });
});

// ---------------------------------------------------------------------------
// Compaction and the read-before-edit invariant
// ---------------------------------------------------------------------------

/**
 * The invariant is bookkeeping over the MODEL's context, not over ours: the
 * tracker holds the bytes in main-process memory whatever compaction does, but
 * the model only has what is still in the transcript. Clipping a read_file
 * result to 400 characters therefore removes the invariant's premise while
 * leaving `hasBeenRead` true — and the next edit builds a SEARCH block from
 * memory, misses, and does it twice more before the stuck detector fires.
 */
describe('Compactor forgets reads it clipped', () => {
  const LONG = 'x'.repeat(4000);

  /** An assistant read_file call plus its result, as history. */
  const readPair = (id: string, path: string, body: string) => [
    {
      role: 'assistant' as const,
      content: [{ type: 'tool_use', id, name: 'read_file', input: { path } }],
    },
    {
      role: 'user' as const,
      content: [{ type: 'tool_result', tool_use_id: id, content: body }],
    },
  ];

  function setup(history: unknown[]) {
    const tracker = new FileStateTracker();
    const historyRef = { current: history } as unknown as HistoryRef;
    const deps = makeDeps(historyRef, { fileStateTracker: tracker });
    // Force the prune tier to fire: 60% <= fill < 75%.
    const compactor = new Compactor(deps);
    vi.spyOn(compactor, 'buildBreakdown').mockReturnValue({
      current: 65,
      max: 100,
    } as unknown as ReturnType<Compactor['buildBreakdown']>);
    return { tracker, compactor, historyRef };
  }

  it('drops the read record for a file whose body it clipped', () => {
    const history = [
      ...readPair('r1', 'src/old.ts', LONG),
      ...buildHistory(8),
    ];
    const { tracker, compactor } = setup(history);
    tracker.recordRead('src/old.ts', LONG);
    expect(tracker.hasBeenRead('src/old.ts')).toBe(true);

    expect(compactor.maybePrunePass()).toBe(true);

    expect(tracker.hasBeenRead('src/old.ts')).toBe(false);
  });

  // The transcript says what a prune did, so the report has to count only
  // what the model actually lost — not a file still readable in the tail.
  it('reports what it cleared: the files to read again and the turns kept', () => {
    const history = [
      ...readPair('r1', 'src/old.ts', LONG),
      ...readPair('r2', 'src/old.ts', LONG),
      ...readPair('r3', 'src/other.ts', LONG),
      ...buildHistory(6),
      ...readPair('r4', 'src/fresh.ts', LONG),
    ];
    const { compactor } = setup(history);
    expect(compactor.lastPrune).toBeNull();
    expect(compactor.maybePrunePass()).toBe(true);
    expect(compactor.lastPrune).toMatchObject({ keptTurns: 8, forgottenFiles: 2, beforeTokens: 65 });
  });

  it('keeps the record for a file still readable in the preserved tail', () => {
    // PRESERVE_RECENT_TURNS = 8, so this pair survives untouched.
    const history = [
      ...readPair('r1', 'src/old.ts', LONG),
      ...buildHistory(6),
      ...readPair('r2', 'src/fresh.ts', LONG),
    ];
    const { tracker, compactor } = setup(history);
    tracker.recordRead('src/old.ts', LONG);
    tracker.recordRead('src/fresh.ts', LONG);

    expect(compactor.maybePrunePass()).toBe(true);

    expect(tracker.hasBeenRead('src/old.ts')).toBe(false);
    expect(tracker.hasBeenRead('src/fresh.ts')).toBe(true);
  });

  it('leaves an untouched short read alone', () => {
    const history = [
      ...readPair('r1', 'src/small.ts', 'tiny'),
      ...readPair('r2', 'src/big.ts', LONG),
      ...buildHistory(8),
    ];
    const { tracker, compactor } = setup(history);
    tracker.recordRead('src/small.ts', 'tiny');
    tracker.recordRead('src/big.ts', LONG);

    expect(compactor.maybePrunePass()).toBe(true);

    expect(tracker.hasBeenRead('src/small.ts')).toBe(true);
    expect(tracker.hasBeenRead('src/big.ts')).toBe(false);
  });

  it('works without a tracker wired', () => {
    const history = [...readPair('r1', 'src/old.ts', LONG), ...buildHistory(8)];
    const historyRef = { current: history } as unknown as HistoryRef;
    const compactor = new Compactor(makeDeps(historyRef));
    vi.spyOn(compactor, 'buildBreakdown').mockReturnValue({
      current: 65,
      max: 100,
    } as unknown as ReturnType<Compactor['buildBreakdown']>);
    expect(() => compactor.maybePrunePass()).not.toThrow();
  });
});
/**
 * The prune tier's absolute floor.
 *
 * The 60% fill gate measures capacity; the bill measures tokens. Against the
 * 131k windows every Ollama model reports, 60% is 78k — and across 1,057
 * audited requests the heaviest chat ever recorded peaked at 51k, so the
 * whole prune tier was dead code exactly in the chats that carried 25-36k of
 * stale tool bodies into every request. The floor turns it on at real-world
 * sizes without touching the ratio semantics for small windows.
 */
describe('Compactor prune floor', () => {
  const LONG = 'y'.repeat(4000);

  const readPair = (id: string, path: string, body: string) => [
    {
      role: 'assistant' as const,
      content: [{ type: 'tool_use', id, name: 'read_file', input: { path } }],
    },
    {
      role: 'user' as const,
      content: [{ type: 'tool_result', tool_use_id: id, content: body }],
    },
  ];

  function compactorAt(current: number, max: number) {
    const history = [...readPair('r1', 'src/stale.ts', LONG), ...buildHistory(8)];
    const historyRef = { current: history } as unknown as HistoryRef;
    const compactor = new Compactor(makeDeps(historyRef));
    vi.spyOn(compactor, 'buildBreakdown').mockReturnValue({
      current,
      max,
    } as unknown as ReturnType<Compactor['buildBreakdown']>);
    return { compactor, historyRef, before: history };
  }

  it('prunes on absolute bulk even when a big window keeps the ratio low', () => {
    // 25k of 131k is 19% — the ratio gate alone never fires here, which is
    // exactly the measured shape of every heavy real chat.
    const { compactor } = compactorAt(25_000, 131_000);
    expect(compactor.maybePrunePass()).toBe(true);
  });

  it('leaves a normal-sized chat alone', () => {
    const { compactor, historyRef, before } = compactorAt(15_000, 131_000);
    expect(compactor.maybePrunePass()).toBe(false);
    expect(historyRef.current).toBe(before);
  });

  it('still defers to tier-2 above the auto-compact threshold', () => {
    // 76% fill is past the floor too — but summarisation owns it there.
    const { compactor } = compactorAt(100_000, 131_000);
    expect(compactor.maybePrunePass()).toBe(false);
  });

  it('ratio gate still works for small windows under the floor', () => {
    // 13k of 20k is 65% — inside the [60%, 75%) band, under the floor.
    const { compactor } = compactorAt(13_000, 20_000);
    expect(compactor.maybePrunePass()).toBe(true);
  });
});

/**
 * The ratio gate is dead on a model that declares a very large window.
 *
 * `PRUNE_FLOOR_TOKENS` was added one tier down for exactly this, and only
 * there. `deepseek-flash` declares 1,000,000 tokens, so 0.75 is 750,000 and
 * nothing ever reached it. Measured on this machine's own `llm-audit.jsonl`:
 * one conversation of 377 requests climbed 8k → 231k with ZERO drops over 30k
 * between consecutive requests. Compaction never fired once, while every
 * Ollama model in the same log sat at a p50 of 13k — which is what a
 * transcript costs when its gate is reachable.
 */
describe('auto-compact ceiling', () => {
  /** A history big enough to matter. Sized by message count rather than by
   *  token arithmetic — the tokenizer compresses repeated characters, so what
   *  a test can honestly do is build something large and then ASSERT what the
   *  breakdown says about it. */
  function bigHistory(messages: number): HistoryRef {
    const body = 'x'.repeat(16_000);
    return {
      current: Array.from({ length: messages }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: body,
      })),
    };
  }

  function compactorOver(windowTokens: number, historyRef: HistoryRef): Compactor {
    const deps = makeDeps(historyRef);
    (deps.agent.getContextWindow as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      windowTokens
    );
    return new Compactor(deps);
  }

  it('fires on a window whose ratio it could never reach', () => {
    const c = compactorOver(1_000_000, bigHistory(120));
    const { current, max } = c.buildBreakdown();

    // The preconditions, stated rather than assumed: past the ceiling, and
    // nowhere near the ratio. This is the shape of every request in the log.
    expect(current).toBeGreaterThan(150_000);
    expect(current / max).toBeLessThan(0.75);

    expect(c.shouldAutoCompact()).toBe(true);
  });

  it('leaves the same model alone while it is still small', () => {
    const c = compactorOver(1_000_000, bigHistory(8));
    expect(c.buildBreakdown().current).toBeLessThan(150_000);
    expect(c.shouldAutoCompact()).toBe(false);
  });

  it('changes nothing for an ordinary window, which reaches its ratio first', () => {
    // 128k x 0.75 = 96k, under the 150k ceiling, so the ratio still decides —
    // this fires for a history the ceiling would have let through.
    const c = compactorOver(128_000, bigHistory(60));
    const { current } = c.buildBreakdown();
    expect(current).toBeGreaterThan(96_000);
    expect(current).toBeLessThan(150_000);
    expect(c.shouldAutoCompact()).toBe(true);
  });

  it('never compacts an ordinary window sooner than its ratio said', () => {
    // The ceiling is 0.75 of 200k, the largest ordinary window in the
    // catalogue. Below both, nothing fires.
    const c = compactorOver(200_000, bigHistory(20));
    const { current } = c.buildBreakdown();
    expect(current).toBeLessThan(150_000);
    expect(c.shouldAutoCompact()).toBe(false);
  });
});

/**
 * The gate and the gauge, one expression.
 *
 * `buildBreakdown` reported the flat 0.75 and `ContextGauge` drew it, so on a
 * 1,000,000-token declaration the app said "16% used" in calm ink at the exact
 * moment the harness compacted. Worse, the meter's "approaching" tier was a
 * fixed 0.7 — PAST a 0.15 compaction point — so the two warning tiers came out
 * in the wrong order on precisely the windows that needed them.
 */
describe('autoCompactRatioFor', () => {
  it('is the plain ratio on an ordinary window', () => {
    expect(autoCompactRatioFor(128_000)).toBe(0.75);
    expect(autoCompactRatioFor(131_000)).toBe(0.75);
  });

  it('meets the ratio exactly on the largest ordinary window', () => {
    // 200k x 0.75 = 150k = the ceiling. The two agree by construction, which
    // is why the ceiling can never make an ordinary model compact sooner.
    expect(autoCompactRatioFor(200_000)).toBe(0.75);
  });

  it('collapses to the ceiling on a window the ratio could never reach', () => {
    expect(autoCompactRatioFor(1_000_000)).toBeCloseTo(0.15, 5);
  });

  it('is what the breakdown reports, so the meter cannot draw a different number', () => {
    const deps = makeDeps({ current: [{ role: 'user', content: 'hi' }] });
    (deps.agent.getContextWindow as unknown as ReturnType<typeof vi.fn>).mockReturnValue(1_000_000);
    expect(new Compactor(deps).buildBreakdown().autoCompactAt).toBeCloseTo(0.15, 5);
  });

  it('answers the flat threshold for a window it cannot believe', () => {
    // A provider that reports 0, or NaN from a catalogue gap: a ratio of
    // Infinity would compact every turn.
    expect(autoCompactRatioFor(0)).toBe(0.75);
    expect(autoCompactRatioFor(Number.NaN)).toBe(0.75);
  });
});

describe('the skills a prune pass took away', () => {
  /**
   * `run_skill` RETURNS the skill text, so its `tool_result` IS the protocol.
   * Once the tier-1 pass clips it to 400 characters the model no longer has
   * it, while `Agent.skillsLoaded` goes on saying it was followed — and the
   * write gate that reads that Set promises, in its own refusal, "This is
   * asked once".
   *
   * `prune.test.ts` proves the pass names the skill and
   * `skill-forgotten.test.ts` proves the Agent acts on the name. This is the
   * wire between them, which mutation found was carrying nothing: removing
   * the hand-over left every other suite green.
   */
  const skillLoad = (id: string, body: string) => [
    {
      role: 'assistant' as const,
      content: [{ type: 'tool_use', id, name: 'run_skill', input: { skill: 'vellum-design' } }],
    },
    {
      role: 'user' as const,
      content: [{ type: 'tool_result', tool_use_id: id, content: body }],
    },
  ];

  /** Past PRUNE_FLOOR_TOKENS (20k) so the pass fires on the absolute gate. */
  const heavy = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `filler ${i} ` + 'x'.repeat(4000),
    }));

  it("keeps a skill's newest body through the prune, so the write gate is not re-armed", () => {
    // Clipping it cost a refused write and a fresh run_skill of the same body
    // after every prune — three times in one measured deepseek-flash run.
    const body = 'PROTOCOL '.repeat(800);
    const historyRef: HistoryRef = { current: [...skillLoad('s1', body), ...heavy(30)] as never };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    compactor.maybePrunePass();
    expect(deps.agent.forgetSkill).not.toHaveBeenCalled();
    const kept = historyRef.current[1] as unknown as { content: Array<{ content: string }> };
    expect(kept.content[0]!.content).toBe(body);
  });

  it('tells the agent to stop vouching for a skill whose load a compaction summarised away', async () => {
    // After the two-message head, so the load lands in the summarised middle.
    const historyRef: HistoryRef = {
      current: [...heavy(2), ...skillLoad('s1', 'PROTOCOL '.repeat(800)), ...heavy(30)] as never,
    };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    await compactor.compact({ reason: 'manual' });
    expect(deps.agent.forgetSkill).toHaveBeenCalledWith('vellum-design');
  });

  it('says nothing when the skill load is in the preserved tail', () => {
    // PRESERVE_RECENT_TURNS = 8: a load inside it was never clipped, so the
    // model still has the protocol in front of it.
    const historyRef: HistoryRef = {
      current: [...heavy(30), ...skillLoad('s1', 'PROTOCOL '.repeat(800))] as never,
    };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    compactor.maybePrunePass();
    expect(deps.agent.forgetSkill).not.toHaveBeenCalled();
  });

  it('keeps a skill still legible in the tail, even though a copy was clipped', () => {
    // The same subtraction forgetPrunedReads makes, and for the same
    // reason: loaded twice, clipped once, the surviving copy is readable.
    const historyRef: HistoryRef = {
      current: [
        ...skillLoad('s1', 'PROTOCOL '.repeat(800)),
        ...heavy(30),
        ...skillLoad('s2', 'PROTOCOL '.repeat(800)),
      ] as never,
    };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    expect(compactor.maybePrunePass()).toBe(true);
    expect(deps.agent.forgetSkill).not.toHaveBeenCalled();
  });

  it('says nothing when nothing was clipped', () => {
    const historyRef: HistoryRef = { current: heavy(30) as never };
    const deps = makeDeps(historyRef);
    const compactor = new Compactor(deps);

    compactor.maybePrunePass();
    expect(deps.agent.forgetSkill).not.toHaveBeenCalled();
  });
});
