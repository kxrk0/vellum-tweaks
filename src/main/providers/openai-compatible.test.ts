import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StreamChunk, StreamRequest } from './types';
import { TRUNCATED_ARGS_KEY } from './json-repair';

/**
 * The OpenAI-compatible adapter uses the `openai` SDK; we mock the
 * constructor so `client.chat.completions.create({ stream: true })`
 * yields the chunks our test scripts produce. Each test calls
 * `setScript(...)` before instantiating the provider, then drains the
 * adapter's `stream(...)` to collect the canonical `StreamChunk` events.
 *
 * Chunks here mimic the actual OpenAI SDK shape — `{ choices: [{ delta, finish_reason }], usage? }` —
 * which is what `await client.chat.completions.create(...)` resolves to
 * (an async iterable of ChatCompletionChunk objects).
 */

interface OAIChunk {
  choices: Array<{
    delta: {
      content?: string;
      reasoning_content?: string;
      reasoning?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

let scriptedChunks: OAIChunk[] = [];
/** The body of the last `chat.completions.create` — what actually went out. */
let lastRequestBody: Record<string, unknown> = {};

vi.mock('openai', () => {
  return {
    default: class OpenAI {
      chat = {
        completions: {
          create: vi.fn(async (body: Record<string, unknown>) => {
            lastRequestBody = body;
            return {
              async *[Symbol.asyncIterator](): AsyncIterator<OAIChunk> {
                for (const c of scriptedChunks) yield c;
              },
            };
          }),
        },
      };
    },
  };
});

// Lazy import AFTER vi.mock is set up so the mock takes effect.
const { OpenAICompatibleProvider, createThinkTagSplitter, buildOpenAiMessages } = await import('./openai-compatible');

function provider() {
  return new OpenAICompatibleProvider({
    id: 'openai',
    displayName: 'Test',
    baseURL: 'https://test.example/v1',
    staticModels: [
      {
        id: 'm',
        displayName: 'M',
        contextWindow: 1,
        inputCostPerMTok: 0,
        outputCostPerMTok: 0,
        supportsFunctionCalling: true,
        supportsParallelToolUse: true,
        supportsStreaming: true,
      },
    ],
  });
}

async function drain(): Promise<StreamChunk[]> {
  const out: StreamChunk[] = [];
  for await (const c of provider().stream(
    { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
    'k',
  )) {
    out.push(c);
  }
  return out;
}

beforeEach(() => {
  scriptedChunks = [];
});

describe('OpenAI-compatible adapter — content streaming', () => {
  it('emits message-start once, concatenated text from content deltas, message-stop', async () => {
    scriptedChunks = [
      // Use longer content so the <think>-tag splitter's hold buffer doesn't
      // accumulate the whole thing (it retains the trailing `</think>`.length
      // bytes for partial-tag detection — short test strings fit entirely in
      // the hold window and only surface on flush).
      { choices: [{ delta: { content: 'merhaba dunya, hosgeldin' } }] },
      { choices: [{ delta: { content: ' Vellum kullanicisi.' } }] },
      {
        choices: [{ delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 2 },
      },
    ];
    const chunks = await drain();
    expect(chunks[0]).toEqual({ type: 'message-start', usage: { inputTokens: 0 } });
    const concatenated = chunks
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    expect(concatenated).toBe('merhaba dunya, hosgeldin Vellum kullanicisi.');
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop?.stopReason).toBe('end_turn');
    expect(stop?.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
  });

  it('reads usage from a trailing chunk whose choices array is EMPTY (include_usage final chunk)', async () => {
    // The actual regression: vanilla OpenAI / Groq / DeepSeek emit the token
    // totals on a FINAL chunk that has NO choices. The `if (!choice) continue`
    // guard used to skip that chunk entirely, leaving inputTokens/outputTokens
    // at 0 and zeroing spend tracking + the audit log for every compatible
    // provider. Usage must now be read before the guard.
    scriptedChunks = [
      { choices: [{ delta: { content: 'merhaba dunya hosgeldin' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 128, completion_tokens: 64 } },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop?.usage).toEqual({ inputTokens: 128, outputTokens: 64 });
    expect(stop?.stopReason).toBe('end_turn');
  });

  it('routes reasoning_content / reasoning fields to thinking-delta', async () => {
    scriptedChunks = [
      { choices: [{ delta: { reasoning_content: 'düşünüyorum...' } }] },
      { choices: [{ delta: { reasoning: ' devam ediyorum' } }] },
      { choices: [{ delta: { content: 'cevap' }, finish_reason: 'stop' }] },
    ];
    const chunks = await drain();
    const thinking = chunks
      .filter((c) => c.type === 'thinking-delta')
      .map((c) => (c as { text: string }).text);
    expect(thinking).toEqual(['düşünüyorum...', ' devam ediyorum']);
    const texts = chunks
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text);
    expect(texts).toEqual(['cevap']);
  });
});

describe('OpenAI-compatible adapter — tool_use streaming', () => {
  it('emits tool-use-start, tool-input-delta×N, tool-use-stop with parsed input', async () => {
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'call_abc', function: { name: 'read_file', arguments: '' } },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { arguments: '{"pa' } }],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { arguments: 'th":"a.ts"}' } }],
            },
          },
        ],
      },
      {
        choices: [{ delta: {}, finish_reason: 'tool_calls' }],
      },
    ];

    const chunks = await drain();
    expect(chunks.filter((c) => c.type === 'tool-use-start')).toEqual([
      { type: 'tool-use-start', id: 'call_abc', name: 'read_file' },
    ]);
    const deltas = chunks
      .filter((c) => c.type === 'tool-input-delta')
      .map((c) => (c as { partialJson: string }).partialJson);
    expect(deltas).toEqual(['{"pa', 'th":"a.ts"}']);

    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    expect(stop?.finalInput).toEqual({ path: 'a.ts' });

    const final = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(final?.stopReason).toBe('tool_use');
  });

  it('continuation chunks missing `index` fall back to the last seen tool index', async () => {
    // Regression test for the bug fixed at src/main/providers/openai-compatible.ts —
    // some non-OpenAI gateways omit `index` on subsequent argument chunks for the
    // same tool call. Without the lastToolIndex fallback the args land in a phantom
    // tool entry and concatenate as malformed JSON.
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c1', function: { name: 'write_to_file', arguments: '{"' } },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            // `index` missing — adapter must remember it was tool 0.
            delta: {
              tool_calls: [{ function: { arguments: 'path":"x.ts","content":"hi"}' } }],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];

    const chunks = await drain();
    const starts = chunks.filter((c) => c.type === 'tool-use-start');
    expect(starts).toHaveLength(1); // not 2 — no phantom tool entry

    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    expect(stop?.finalInput).toEqual({ path: 'x.ts', content: 'hi' });
  });

  it('parallel tool_calls produce independent start/stop pairs by index', async () => {
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c0', function: { name: 'a', arguments: '{"x":1}' } },
                { index: 1, id: 'c1', function: { name: 'b', arguments: '{"y":2}' } },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];

    const chunks = await drain();
    const starts = chunks.filter((c) => c.type === 'tool-use-start') as Array<{ id: string; name: string }>;
    expect(starts.map((s) => `${s.id}:${s.name}`)).toEqual(['c0:a', 'c1:b']);

    const stops = chunks.filter((c) => c.type === 'tool-use-stop') as Array<{
      id: string;
      finalInput: Record<string, unknown>;
    }>;
    expect(stops).toHaveLength(2);
    expect(stops.find((s) => s.id === 'c0')?.finalInput).toEqual({ x: 1 });
    expect(stops.find((s) => s.id === 'c1')?.finalInput).toEqual({ y: 2 });
  });

  it('a truncated tool argument is completed AND labelled as truncated', async () => {
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c', function: { name: 'f', arguments: '{"a":1' /* missing brace */ } },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];

    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    // The completion is still made — the object is usable to look at — but the
    // agent refuses to RUN it, because the missing half never arrived.
    expect(stop?.finalInput).toEqual({ a: 1, [TRUNCATED_ARGS_KEY]: true });
  });
  it('unrepairable argument garbage falls back to __invalidJson, never throws', async () => {
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c', function: { name: 'f', arguments: 'garbage ][ not json' } },
              ],
            },
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];

    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    expect(stop?.finalInput).toEqual({ __invalidJson: 'garbage ][ not json' });
  });
});

describe('buildOpenAiMessages — assistant content validity', () => {
  it('an assistant turn with only a thinking block and no tool calls is not null content', () => {
    // OpenAI rejects { role:'assistant', content:null } with no tool_calls.
    // Thinking blocks are dropped in the OpenAI shape, so such a turn must
    // coerce to an empty string rather than null.
    const msgs = buildOpenAiMessages({
      model: 'x',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: [{ type: 'thinking', text: 'pondering', signature: 's' }] },
      ],
    });
    const assistant = msgs.find((m) => m.role === 'assistant')!;
    expect(assistant.content).toBe('');
    expect('tool_calls' in assistant).toBe(false);
  });

  it('an assistant turn with tool calls keeps null content + tool_calls', () => {
    const msgs = buildOpenAiMessages({
      model: 'x',
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a.ts' } }],
        },
      ],
    });
    const assistant = msgs.find((m) => m.role === 'assistant') as {
      content: string | null;
      tool_calls?: unknown[];
    };
    expect(assistant.content).toBeNull();
    expect(assistant.tool_calls).toHaveLength(1);
  });
});

describe('<think> tag splitter (createThinkTagSplitter)', () => {
  it('emits plain text whole on feed, holding nothing back', () => {
    const s = createThinkTagSplitter();
    // The splitter used to withhold a fixed eight bytes from every chunk and
    // release them only on flush — which runs AFTER the tool calls are
    // yielded, so a sentence interrupted by a tool call had its last few
    // characters emitted below its own tool card. Prose has no `<` in it;
    // nothing should be held.
    const fed = s.feed('Dosyayı oluşturuyorum.');
    expect(fed).toEqual([{ type: 'text-delta', text: 'Dosyayı oluşturuyorum.' }]);
    expect(s.flush()).toEqual([]);
  });

  it('holds back only a tail that could still grow into a tag', () => {
    const s = createThinkTagSplitter();
    expect(s.feed('kod yazdım <thi')).toEqual([
      { type: 'text-delta', text: 'kod yazdım ' },
    ]);
    // The withheld '<thi' surfaces as ordinary text once the stream ends
    // without completing the tag.
    expect(s.flush()).toEqual([{ type: 'text-delta', text: '<thi' }]);
  });

  it('does not hold a `<` that cannot be a tag', () => {
    const s = createThinkTagSplitter();
    // `a < b` ends on 'b', so no suffix is a prefix of `<think>`.
    expect(s.feed('a < b')).toEqual([{ type: 'text-delta', text: 'a < b' }]);
  });

  it('routes <think>…</think> content to thinking-delta', () => {
    const s = createThinkTagSplitter();
    const out: StreamChunk[] = [];
    out.push(...s.feed('before <think>reasoning</think> after'));
    out.push(...s.flush());
    const text = out
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    const thinking = out
      .filter((c) => c.type === 'thinking-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    expect(text).toBe('before  after');
    expect(thinking).toBe('reasoning');
  });

  it('handles tags that split across feed boundaries', () => {
    const s = createThinkTagSplitter();
    const out: StreamChunk[] = [];
    out.push(...s.feed('hi <thi'));
    out.push(...s.feed('nk>secret</thi'));
    out.push(...s.feed('nk>bye'));
    out.push(...s.flush());
    const text = out
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    const thinking = out
      .filter((c) => c.type === 'thinking-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    expect(text).toBe('hi bye');
    expect(thinking).toBe('secret');
  });

  it('flushes a stream that ends mid-thinking without dropping chars', () => {
    const s = createThinkTagSplitter();
    const out: StreamChunk[] = [];
    out.push(...s.feed('a <think>b'));
    out.push(...s.flush());
    const text = out
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    const thinking = out
      .filter((c) => c.type === 'thinking-delta')
      .map((c) => (c as { text: string }).text)
      .join('');
    expect(text).toBe('a ');
    expect(thinking).toBe('b');
  });
});

/* ------------------------------------------------------------------ */
/* Seeing agent — tool_result images                                    */
/* ------------------------------------------------------------------ */

describe('buildOpenAiMessages — screenshots in a tool result', () => {
  const shot = {
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: 'image/jpeg', data: 'AAAA' },
  };
  const frame = (): StreamRequest => ({
    model: 'm',
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'call_1',
            content: [{ type: 'text', text: 'Captured screenshot of file:///x.html' }, shot],
          },
        ],
      },
    ],
  }) as unknown as StreamRequest;

  it('sends the image as a follow-up user message when the model can see', () => {
    const out = buildOpenAiMessages(frame(), { vision: true });
    expect(out[0]!.role).toBe('tool');
    const follow = out[1] as { role: string; content: Array<{ type: string; image_url?: { url: string } }> };
    expect(follow.role).toBe('user');
    const img = follow.content.find((c) => c.type === 'image_url');
    expect(img?.image_url?.url).toBe('data:image/jpeg;base64,AAAA');
  });

  it('keeps the tool message first — a tool result may not be interleaved', () => {
    const out = buildOpenAiMessages(frame(), { vision: true });
    expect((out[0] as { tool_call_id?: string }).tool_call_id).toBe('call_1');
  });

  it('tells a text-only model the image was dropped instead of silently dropping it', () => {
    const out = buildOpenAiMessages(frame(), { vision: false });
    expect(out).toHaveLength(1);
    const content = (out[0] as { content: string }).content;
    expect(content).toContain('Captured screenshot');
    expect(content).toContain('could not be sent');
    expect(content).toContain('did NOT receive');
  });

  it('leaves an image-free tool result exactly as it was', () => {
    const req = {
      model: 'm',
      messages: [
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'c', content: [{ type: 'text', text: 'ok' }] }],
        },
      ],
    } as unknown as StreamRequest;
    const out = buildOpenAiMessages(req, { vision: true });
    expect(out).toHaveLength(1);
    expect((out[0] as { content: string }).content).toBe('ok');
  });
});

describe('buildOpenAiMessages — an image the user attached', () => {
  const png = { type: 'base64' as const, media_type: 'image/png', data: 'AAAA' };
  const withImage = {
    model: 'x',
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: 'localhost kapalı, ssi görebiliyor musun' },
          { type: 'image' as const, source: png },
        ],
      },
    ],
  };

  it('reaches a vision model in its own message', () => {
    // It used to be filtered out of the user's own message: only tool_result
    // images were read here, so the model answered a prompt about a picture
    // nobody had sent it — on every provider that speaks this dialect.
    const out = buildOpenAiMessages(withImage, { vision: true });
    expect(out).toHaveLength(1);
    const parts = out[0]!.content as Array<{ type: string; image_url?: { url: string } }>;
    expect(parts.map((p) => p.type)).toEqual(['text', 'image_url']);
    expect(parts[1]!.image_url!.url).toBe('data:image/png;base64,AAAA');
  });

  it('is carried with no text block of its own', () => {
    const out = buildOpenAiMessages(
      { model: 'x', messages: [{ role: 'user', content: [{ type: 'image', source: png }] }] },
      { vision: true }
    );
    const parts = out[0]!.content as Array<{ type: string }>;
    expect(parts.map((p) => p.type)).toEqual(['image_url']);
  });

  it('tells a text-only model that it did NOT receive the image', () => {
    // Silence here is worse than the refusal: a model not told the attachment
    // was dropped describes it from the prompt around it.
    const out = buildOpenAiMessages(withImage, { vision: false });
    expect(out).toHaveLength(1);
    const content = out[0]!.content as string;
    expect(content).toContain('localhost kapalı');
    expect(content).toContain('did NOT receive');
    expect(content).toContain('1 image');
  });

  it('leaves a plain text message alone', () => {
    const out = buildOpenAiMessages(
      { model: 'x', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
      { vision: true }
    );
    expect(out[0]!.content).toBe('hi');
  });
});

describe('a stream that never says why it stopped', () => {
  // Gemini 3.x through Google's OpenAI-compatible endpoint ends every stream
  // without a `finish_reason`. What the stream DID is the only thing left to
  // read it by, and the order matters (user screenshots 2026-09-14).
  it('is a TOOL turn when a call is pending — the call must still run', async () => {
    scriptedChunks = [
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'call_1', function: { name: 'list_files', arguments: '{"path":"."}' } },
              ],
            },
          },
        ],
      },
    ];
    const out = await drain();
    const stop = out.find((c) => c.type === 'message-stop');
    // Reading this as a cut answer left the row on screen and the call unrun.
    expect(stop && 'stopReason' in stop ? stop.stopReason : null).toBe('tool_use');
  });

  it('is a CUT answer when text arrived and nothing is pending', async () => {
    scriptedChunks = [{ choices: [{ delta: { content: 'half a sent' } }] }];
    const out = await drain();
    const stop = out.find((c) => c.type === 'message-stop');
    expect(stop && 'stopReason' in stop ? stop.stopReason : null).toBe('max_tokens');
  });

  it('is an ordinary end when the stream said nothing at all', async () => {
    scriptedChunks = [{ choices: [{ delta: {} }] }];
    const out = await drain();
    const stop = out.find((c) => c.type === 'message-stop');
    expect(stop && 'stopReason' in stop ? stop.stopReason : null).toBe('end_turn');
  });

  it('leaves a stream that DID say why it stopped alone', async () => {
    scriptedChunks = [
      { choices: [{ delta: { content: 'done.' }, finish_reason: 'stop' }] },
    ];
    const out = await drain();
    const stop = out.find((c) => c.type === 'message-stop');
    expect(stop && 'stopReason' in stop ? stop.stopReason : null).toBe('end_turn');
  });
});

describe('parallel_tool_calls', () => {
  // Google's compatibility layer documents no such field, and an undocumented
  // field is a guess about someone else's parser — worth removing while
  // Gemini answers one sentence and stops (2026-09-14).
  const withFlag = (flag?: boolean) =>
    new OpenAICompatibleProvider({
      id: 'google',
      displayName: 'Test',
      baseURL: 'https://test.example/v1',
      staticModels: [],
      modelsEndpoint: null,
      ...(flag === undefined ? {} : { parallelToolCallsFlag: flag }),
    });

  async function send(p: ReturnType<typeof withFlag>): Promise<void> {
    scriptedChunks = [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }];
    for await (const _ of p.stream(
      {
        model: 'm',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ name: 't', description: 'd', input_schema: { type: 'object', properties: {} } }],
      },
      'k'
    )) {
      void _;
    }
  }

  it('rides along by default — some servers need it to call more than once', async () => {
    await send(withFlag(undefined));
    expect(lastRequestBody['parallel_tool_calls']).toBe(true);
  });

  it('is left out where the provider has never documented it', async () => {
    await send(withFlag(false));
    expect('parallel_tool_calls' in lastRequestBody).toBe(false);
    // The tools themselves still go.
    expect(Array.isArray(lastRequestBody['tools'])).toBe(true);
  });
});

/**
 * A stream that never says what it cost.
 *
 * `include_usage` is set, but the final usage chunk does not always arrive —
 * a route drops it, a proxy truncates, a local daemon answers without one.
 * Measured across this machine's whole audit log, 3,380 successful requests:
 * 235 carry no `inputTokens` at all, and every one of them carries
 * `outputTokens: 0`. Twenty-two of those are from September, so the current
 * build still does it on about one request in a hundred.
 *
 * The asymmetry names the bug. `inputTokens` and `outputTokens` both started
 * at 0 in the stream loop, so a missing usage chunk asserted that the request
 * cost nothing; the agent then guarded the input with `> 0` — a workaround for
 * the assertion — and passed the output straight through. So the audit row
 * claimed zero output for a turn that had streamed text for four and a half
 * seconds, and the spend ledger counted the whole request as free.
 *
 * Two lines below the initialisation, the comment on `cacheReadTokens` states
 * the rule this broke: "undefined = the provider said nothing, which is a
 * different fact from a zero-token hit and the only one that explains a silent
 * bill." The same is true of the bill itself.
 */
describe('usage the provider never sent', () => {
  it('says nothing rather than zero', async () => {
    scriptedChunks = [
      { choices: [{ delta: { content: 'an answer' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop).toBeTruthy();
    expect(stop!.usage.inputTokens).toBeUndefined();
    expect(stop!.usage.outputTokens).toBeUndefined();
  });

  it('still reports a genuine zero when the provider says zero', async () => {
    // A turn that really produced nothing is a fact worth keeping, and it is
    // not the same row as one nobody counted.
    scriptedChunks = [
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 40, completion_tokens: 0 } },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop!.usage.inputTokens).toBe(40);
    expect(stop!.usage.outputTokens).toBe(0);
  });

  it('keeps a partial usage object partial', async () => {
    // Some routes send the prompt count and omit the completion count.
    scriptedChunks = [
      { choices: [{ delta: { content: 'x' } }] },
      { choices: [], usage: { prompt_tokens: 12 } },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop!.usage.inputTokens).toBe(12);
    expect(stop!.usage.outputTokens).toBeUndefined();
  });

  it('keeps the cached half INSIDE the prompt count', async () => {
    // This adapter's half of the contract `usage-contract.test.ts` states for
    // Anthropic: `cacheReadTokens` is a subset of `inputTokens`, never a
    // number beside it. Here it is free — `prompt_tokens` already includes
    // `cached_tokens` — and locking it is what makes the contract
    // cross-provider, since five of the six adapters come through this file.
    scriptedChunks = [
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 10,
          prompt_tokens_details: { cached_tokens: 900 },
        },
      },
    ] as OAIChunk[];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop!.usage.inputTokens).toBe(1000);
    expect(stop!.usage.cacheReadTokens).toBe(900);
    expect(stop!.usage.cacheReadTokens!).toBeLessThanOrEqual(stop!.usage.inputTokens!);
  });
});

describe('reasoning effort on the wire', () => {
  const withEffortField = () =>
    new OpenAICompatibleProvider({
      id: 'ollama',
      displayName: 'Test',
      baseURL: 'https://test.example/v1',
      staticModels: [],
      effortParam: (effort) => ({ reasoning_effort: effort }),
    });
  const send = async (p: InstanceType<typeof OpenAICompatibleProvider>, effort?: 'low' | 'medium' | 'high') => {
    scriptedChunks = [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }];
    for await (const _ of p.stream({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...(effort ? { effort } : {}) }, 'k')) void _;
    return lastRequestBody;
  };

  it('is sent in the field the provider named, when a level is set', async () => {
    expect(await send(withEffortField(), 'low')).toMatchObject({ reasoning_effort: 'low' });
    expect(withEffortField().honoursEffort).toBe(true);
  });

  it('is not sent at all without a level, so the provider keeps its default', async () => {
    expect(await send(withEffortField())).not.toHaveProperty('reasoning_effort');
  });

  it('is never sent to a provider that named no field — a strict server rejects an unknown one', async () => {
    const body = await send(provider(), 'high');
    expect(Object.keys(body).some((k) => /reason|effort/i.test(k))).toBe(false);
    expect(provider().honoursEffort).toBe(false);
  });
});
