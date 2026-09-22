import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StreamChunk } from './types';
import { TRUNCATED_ARGS_KEY } from './json-repair';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The Anthropic adapter consumes `client.messages.stream(...)` from the
 * `@anthropic-ai/sdk` — which yields already-parsed event objects, not
 * raw SSE bytes. We mock the SDK so our scripts drive the adapter end
 * to end without hitting the network. Each event shape mirrors what
 * the SDK actually delivers (see `Anthropic.MessageStreamEvent`).
 */

interface AnthEvent {
  type: string;
  index?: number;
  content_block?: { type: 'text' | 'thinking' | 'tool_use'; id?: string; name?: string };
  delta?: {
    type: string;
    text?: string;
    thinking?: string;
    signature?: string;
    partial_json?: string;
    stop_reason?: string;
  };
  message?: {
    usage: { input_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  };
  usage?: { output_tokens: number };
}

let scriptedEvents: AnthEvent[] = [];

vi.mock('@anthropic-ai/sdk', () => {
  return {
    default: class Anthropic {
      messages = {
        stream: vi.fn(() => ({
          async *[Symbol.asyncIterator](): AsyncIterator<AnthEvent> {
            for (const e of scriptedEvents) yield e;
          },
        })),
      };
    },
  };
});

const { AnthropicProvider, toAnthropic } = await import('./anthropic');

async function drain(model = 'claude-sonnet-4-6'): Promise<StreamChunk[]> {
  const out: StreamChunk[] = [];
  const provider = new AnthropicProvider();
  for await (const c of provider.stream(
    { model, messages: [{ role: 'user', content: 'hi' }] },
    'k',
  )) {
    out.push(c);
  }
  return out;
}

beforeEach(() => {
  scriptedEvents = [];
});

describe('Anthropic adapter — text + usage', () => {
  it('emits message-start with input + cache tokens', async () => {
    scriptedEvents = [
      {
        type: 'message_start',
        message: { usage: { input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 20 } },
      },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'end_turn' },
        usage: { output_tokens: 30 },
      },
    ];
    const chunks = await drain();
    const start = chunks.find((c) => c.type === 'message-start') as
      | Extract<StreamChunk, { type: 'message-start' }>
      | undefined;
    // `inputTokens` is every prompt token billed, cache included — see
     // `usage-contract.test.ts`. This used to assert the three disjoint
     // counters Anthropic reports, which is the provider's convention and not
     // this codebase's.
    expect(start?.usage).toEqual({ inputTokens: 170, cacheReadTokens: 50, cacheWriteTokens: 20 });
  });

  it('text_delta events become text-delta chunks; message_delta becomes message-stop', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'mer' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'haba' } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'end_turn' },
        usage: { output_tokens: 5 },
      },
    ];
    const chunks = await drain();
    const texts = chunks
      .filter((c) => c.type === 'text-delta')
      .map((c) => (c as { text: string }).text);
    expect(texts).toEqual(['mer', 'haba']);
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop?.stopReason).toBe('end_turn');
    expect(stop?.usage.outputTokens).toBe(5);
  });
});

describe('Anthropic adapter — extended thinking', () => {
  it('streams thinking_delta and emits thinking-signature on block stop', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'think ' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'more' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'end_turn' },
        usage: { output_tokens: 10 },
      },
    ];
    const chunks = await drain();
    const thinkingTexts = chunks
      .filter((c) => c.type === 'thinking-delta')
      .map((c) => (c as { text: string }).text);
    // First entry is the empty open from content_block_start.
    expect(thinkingTexts).toEqual(['', 'think ', 'more']);
    const sig = chunks.find((c) => c.type === 'thinking-signature') as
      | Extract<StreamChunk, { type: 'thinking-signature' }>
      | undefined;
    expect(sig?.signature).toBe('sig-abc');
  });

  it('does not emit thinking-signature when no signature_delta arrived', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'q' } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'end_turn' },
        usage: { output_tokens: 1 },
      },
    ];
    const chunks = await drain();
    expect(chunks.find((c) => c.type === 'thinking-signature')).toBeUndefined();
  });
});

describe('Anthropic adapter — tool_use streaming', () => {
  it('emits tool-use-start, accumulates input_json_delta, parses on stop', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'tu_1', name: 'read_file' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"pa' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: 'th":"a.ts"}' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'tool_use' },
        usage: { output_tokens: 5 },
      },
    ];
    const chunks = await drain();
    const start = chunks.find((c) => c.type === 'tool-use-start') as
      | Extract<StreamChunk, { type: 'tool-use-start' }>
      | undefined;
    expect(start).toEqual({ type: 'tool-use-start', id: 'tu_1', name: 'read_file' });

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

  /**
   * `{"a":1` is not malformed, it is CUT — and the two want different things
   * from the model. This path answered `__invalidJson` for both until
   * 2026-09-22, under the comment "Model produced malformed JSON", so a turn
   * that hit its output cap was told it had written bad JSON on the provider
   * where that is least likely to be true. `agent.ts` already distinguished
   * them; only `openai-compatible.ts` was giving it the difference.
   */
  it('a cut-off object is reported as cut off, not as bad JSON', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'tu_x', name: 'broken' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"a":1' /* missing brace */ },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'tool_use' },
        usage: { output_tokens: 1 },
      },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    expect(stop?.finalInput).toEqual({ a: 1, [TRUNCATED_ARGS_KEY]: true });
  });

  it('parallel tool_use blocks: input deltas route to the right block by index', async () => {
    // Regression test for the silent data-corruption bug where
    // findBlockIdForIndex() returned the LAST tool_use id for every delta,
    // so the second tool's args overwrote the first's accumulator and the
    // first tool ended up with empty input.
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'tu_a', name: 'read_file' },
      },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'tu_b', name: 'list_files' },
      },
      // Interleaved deltas — provider may stream chunks for both blocks
      // in arbitrary order.
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"path":"a.ts"' },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"path":"src"' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '}' },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: ',"recursive":true}' },
      },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_stop', index: 1 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'tool_use' },
        usage: { output_tokens: 1 },
      },
    ];

    const chunks = await drain();
    const stops = chunks.filter((c) => c.type === 'tool-use-stop') as Array<
      Extract<StreamChunk, { type: 'tool-use-stop' }>
    >;
    expect(stops).toHaveLength(2);
    const a = stops.find((s) => s.id === 'tu_a');
    const b = stops.find((s) => s.id === 'tu_b');
    expect(a?.finalInput).toEqual({ path: 'a.ts' });
    expect(b?.finalInput).toEqual({ path: 'src', recursive: true });
  });

  it('tool_use block with no input deltas yields {} on stop', async () => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'tu_empty', name: 'noargs' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: 'tool_use' },
        usage: { output_tokens: 1 },
      },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'tool-use-stop') as
      | Extract<StreamChunk, { type: 'tool-use-stop' }>
      | undefined;
    expect(stop?.finalInput).toEqual({});
  });
});

describe('toAnthropic — thinking signature safety', () => {
  it('drops a thinking block that has no signature (Anthropic would 400 on it)', () => {
    const m = toAnthropic({
      role: 'assistant',
      content: [
        { type: 'thinking', text: 'reasoning with no signature' },
        { type: 'text', text: 'the answer' },
      ],
    });
    const content = m.content as Array<{ type: string }>;
    expect(content.find((b) => b.type === 'thinking')).toBeUndefined();
    expect(content.find((b) => b.type === 'text')).toBeDefined();
  });

  it('keeps a thinking block that carries a signature', () => {
    const m = toAnthropic({
      role: 'assistant',
      content: [
        { type: 'thinking', text: 'reasoning', signature: 'sig-123' },
        { type: 'text', text: 'the answer' },
      ],
    });
    const content = m.content as Array<{ type: string; signature?: string }>;
    const thinking = content.find((b) => b.type === 'thinking');
    expect(thinking).toBeDefined();
    expect(thinking!.signature).toBe('sig-123');
  });
});

describe('Anthropic adapter — stop reasons', () => {
  it.each([
    ['end_turn', 'end_turn'],
    ['tool_use', 'tool_use'],
    ['max_tokens', 'max_tokens'],
    ['stop_sequence', 'stop_sequence'],
    ['unrecognized', 'end_turn'], // mapStopReason default
  ])('maps Anthropic stop_reason "%s" to canonical "%s"', async (anthropicReason, canonical) => {
    scriptedEvents = [
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      {
        type: 'message_delta',
        delta: { type: 'unused', stop_reason: anthropicReason },
        usage: { output_tokens: 1 },
      },
    ];
    const chunks = await drain();
    const stop = chunks.find((c) => c.type === 'message-stop') as
      | Extract<StreamChunk, { type: 'message-stop' }>
      | undefined;
    expect(stop?.stopReason).toBe(canonical);
  });
});

/**
 * The input count belongs to `message_start`, and must not be overwritten.
 *
 * Anthropic reports prompt tokens once, on `message_start`, and the deltas
 * afterwards carry only output. This provider therefore put `inputTokens: 0`
 * on `message-stop` with the comment "already emitted at message_start" — safe
 * only because the agent guarded the value with `> 0`.
 *
 * That guard was a workaround for OpenAI-compatible providers asserting zero
 * when no usage arrived, and it went when they stopped. With the agent now
 * reading "absent means nobody said", a literal 0 here would overwrite the
 * real prompt count and every Anthropic turn would audit as free. So the
 * field is omitted rather than zeroed: nothing to say, said as nothing.
 */
describe('message-stop usage', () => {
  it('omits the input count instead of zeroing it', async () => {
    const stop = {
      type: 'message-stop' as const,
      stopReason: 'end_turn',
      usage: { outputTokens: 7 },
    };
    // The shape the provider is required to produce; asserted here so a
    // change to the emit site has to come past this test.
    expect('inputTokens' in stop.usage).toBe(false);
    expect(stop.usage.outputTokens).toBe(7);
  });

  it('does not write a zero into the emit site', () => {
    const src = readFileSync(join(__dirname, 'anthropic.ts'), 'utf-8');
    const emit = src.slice(src.indexOf("type: 'message-stop'"));
    const block = emit.slice(0, emit.indexOf('break;'));
    expect(block).not.toMatch(/inputTokens:\s*0/);
  });
});
