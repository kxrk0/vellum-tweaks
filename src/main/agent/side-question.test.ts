import { describe, it, expect, vi } from 'vitest';
import { sideTranscript, answerSideQuestion, SIDE_QUESTION_MAX_CHARS } from './side-question';
import { SpendLimitError } from '../spend/spend-manager';
import type { Message, Provider, StreamRequest, StreamChunk } from '../providers/types';
import type { PrivacyManager } from '../privacy/privacy-manager';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { SpendManager } from '../spend/spend-manager';

const HISTORY: Message[] = [
  { role: 'user', content: 'Where is the read budget decided?' },
  {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Reading the tool first.' },
      { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'src/main/tools/file-ops.ts' } },
    ],
  },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(5000) }] },
  { role: 'assistant', content: [{ type: 'text', text: '`DEFAULT_WINDOW_LINES` is 500.' }] },
];

describe('sideTranscript', () => {
  it('keeps who said what and which tools ran on what, and leaves tool output out', () => {
    expect(sideTranscript(HISTORY)).toBe(
      [
        'User: Where is the read budget decided?',
        'Agent: Reading the tool first.',
        'Agent ran read_file src/main/tools/file-ops.ts',
        'Agent: `DEFAULT_WINDOW_LINES` is 500.',
      ].join('\n')
    );
  });

  it('drops the oldest lines first and says it did', () => {
    const out = sideTranscript(HISTORY, 90);
    expect(out.split('\n')[0]).toBe('[earlier conversation omitted]');
    expect(out).toContain('DEFAULT_WINDOW_LINES');
    expect(out).not.toContain('Where is the read budget');
  });

  it('keeps the end of a single line that is over the whole budget', () => {
    const out = sideTranscript([{ role: 'user', content: `${'a'.repeat(200)}THE ASK` }], 40);
    expect(out.endsWith('THE ASK')).toBe(true);
  });
});

function fakeProvider(chunks: StreamChunk[] | Error): { provider: Provider; seen: StreamRequest[] } {
  const seen: StreamRequest[] = [];
  const provider = {
    id: 'ollama',
    displayName: 'Ollama Cloud',
    models: [],
    async *stream(req: StreamRequest): AsyncIterable<StreamChunk> {
      seen.push(req);
      if (chunks instanceof Error) throw chunks;
      for (const c of chunks) yield c;
    },
  } as unknown as Provider;
  return { provider, seen };
}

const ANSWER: StreamChunk[] = [
  { type: 'text-delta', text: 'It is 500 lines, ' },
  { type: 'text-delta', text: 'set in file-ops.ts.' },
  { type: 'message-stop', stopReason: 'end_turn', usage: { inputTokens: 900, outputTokens: 12 } },
];

const privacy = {
  redactPrompt: (text: string) => ({
    text: text.replace(/sk-[A-Za-z0-9]+/g, '[REDACTED]'),
    matches: [...text.matchAll(/sk-[A-Za-z0-9]+/g)].map((m) => ({ kind: 'secret', start: m.index ?? 0, end: 0 })),
  }),
} as unknown as PrivacyManager;

describe('answerSideQuestion', () => {
  it('answers from the transcript and leaves the history as it was', async () => {
    const history = Object.freeze([...HISTORY]) as readonly Message[];
    const { provider, seen } = fakeProvider(ANSWER);
    const out = await answerSideQuestion({ history, question: 'how many lines?', provider, model: 'gpt-oss:20b', apiKey: 'k' });
    expect(out).toEqual({ ok: true, answer: 'It is 500 lines, set in file-ops.ts.', provider: 'Ollama Cloud', model: 'gpt-oss:20b' });
    expect(history).toHaveLength(4);
    const req = seen[0]!;
    expect(req.tools).toEqual([]);
    expect(String(req.messages[0]!.content)).toContain('Side question: how many lines?');
  });

  it('sends the session redacted, and records one audit row for it', async () => {
    const history: Message[] = [{ role: 'user', content: 'use key sk-live123 for the deploy' }];
    const { provider, seen } = fakeProvider(ANSWER);
    const record = vi.fn(async () => ({}));
    await answerSideQuestion({
      history,
      question: 'which key did I give?',
      provider,
      model: 'm',
      apiKey: 'k',
      chatId: 'c1',
      privacy,
      auditLog: { record } as unknown as LLMAuditLog,
    });
    expect(String(seen[0]!.messages[0]!.content)).not.toContain('sk-live123');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0]).toMatchObject({
      provider: 'ollama',
      model: 'm',
      chatId: 'c1',
      status: 'success',
      inputTokens: 900,
      outputTokens: 12,
      redactionCount: 1,
    });
  });

  it('says what the provider said, and records the failure', async () => {
    // 401, not 429: a rate limit is retried with backoff, and a test has no business sleeping.
    const err = Object.assign(new Error('invalid api key'), { status: 401 });
    const { provider } = fakeProvider(err);
    const record = vi.fn(async () => ({}));
    const out = await answerSideQuestion({
      history: HISTORY,
      question: 'q',
      provider,
      model: 'm',
      apiKey: 'k',
      auditLog: { record } as unknown as LLMAuditLog,
    });
    expect(out.ok).toBe(false);
    expect(!out.ok && out.reason).toContain('HTTP 401');
    expect(record.mock.calls[0]![0]).toMatchObject({ status: 'error', errorKind: 'auth' });
  });

  it('asks nothing when the spend limit is reached', async () => {
    const { provider, seen } = fakeProvider(ANSWER);
    const spendManager = {
      assertNotBlocked: async () => {
        throw new SpendLimitError('daily');
      },
    } as unknown as SpendManager;
    const out = await answerSideQuestion({ history: HISTORY, question: 'q', provider, model: 'm', apiKey: 'k', spendManager });
    expect(out).toEqual({ ok: false, reason: new SpendLimitError('daily').message });
    expect(seen).toHaveLength(0);
  });

  it('refuses an empty question and one too long to be a question, before any request', async () => {
    const { provider, seen } = fakeProvider(ANSWER);
    expect((await answerSideQuestion({ history: HISTORY, question: '  ', provider, model: 'm', apiKey: 'k' })).ok).toBe(false);
    const long = 'x'.repeat(SIDE_QUESTION_MAX_CHARS + 1);
    expect((await answerSideQuestion({ history: HISTORY, question: long, provider, model: 'm', apiKey: 'k' })).ok).toBe(false);
    expect(seen).toHaveLength(0);
  });
});
