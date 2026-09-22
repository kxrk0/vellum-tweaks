/**
 * Per-provider token estimation. No tokenizer is 100% accurate without a
 * round-trip to the model's API, so we use the best locally-available
 * approximation per provider and fall back to character-based estimates when
 * packages are missing.
 *
 * Accuracy tier:
 *   Anthropic / OpenAI family  — gpt-tokenizer (cl100k_base / o200k_base)
 *   Google Gemini              — char ÷ 3.5 (Gemini reports avg 3.5 chars/tok)
 *   Generic fallback           — char ÷ 4
 */

import type { ContentBlock, Message } from '../providers/types';
import type { ProviderId } from '@shared/types';
import { cjsRequire } from '../core/module-dir';

export type TokenizeFn = (text: string) => number;

// ---------------------------------------------------------------------------
// gpt-tokenizer import — guarded so a missing/broken package degrades to the
// char-based fallback without crashing the main process.
// ---------------------------------------------------------------------------
let _gptEncode: ((text: string) => number[]) | null = null;

function getGptEncode(): ((text: string) => number[]) | null {
  if (_gptEncode !== null) return _gptEncode;
  try {
    // `cjsRequire()` and not a bare `require`: this file is loaded as ESM by
    // the CLI, where `require` is a ReferenceError the catch below swallowed —
    // so every run from a checkout counted at char÷4 and nothing said so.
    // Measured on code, which is what a tool result is: 380 tokens against 200.
    const req = cjsRequire();
    if (!req) return null;
    const mod = req('gpt-tokenizer') as { encode: (text: string) => number[] };
    _gptEncode = mod.encode;
    return _gptEncode;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Per-provider tokenizer factory
// ---------------------------------------------------------------------------

/**
 * Return the best tokenizer we have for the given provider / model pair.
 * The returned function is a plain sync (text → token count) — callers
 * should NOT await it.
 */
export function tokenizerFor(providerId: ProviderId, _modelId: string): TokenizeFn {
  switch (providerId) {
    case 'anthropic': {
      // Anthropic uses a BPE vocabulary close to cl100k_base. The official
      // @anthropic-ai/tokenizer package isn't published separately; the SDK's
      // countTokens API requires a network round-trip. gpt-tokenizer on
      // cl100k_base is within ~2% on English prose and code — good enough for
      // auto-compact threshold decisions.
      const enc = getGptEncode();
      if (enc) return (text) => enc(text).length;
      return charFallback(4);
    }

    case 'openai':
    case 'groq':
    case 'deepseek':
    case 'openrouter':
    case 'ollama': {
      // Ollama Cloud's cataloged models (gpt-oss, qwen, deepseek, kimi)
      // all use cl100k-family tokenisers within a few percent. Same fast
      // fallback chain as the other OpenAI-compat providers.
      const enc = getGptEncode();
      if (enc) return (text) => enc(text).length;
      return charFallback(4);
    }

    case 'google':
      // Gemini's SentencePiece tokenizer averages ~3.5 chars/token on code.
      return charFallback(3.5);

    default:
      return charFallback(4);
  }
}

// ---------------------------------------------------------------------------
// Message-level estimators
// ---------------------------------------------------------------------------

/**
 * Walk a canonical message array and sum token counts. Each message
 * incurs a ~3-token envelope overhead (role + formatting).
 */
/**
 * What the estimate is allowed to leave out.
 *
 * `countThinking` defaults to TRUE because the two errors are not symmetric:
 * over-counting compacts a window that was never full, which costs a model
 * call and replaces real history with a summary; under-counting overruns the
 * real window and the request fails outright. A provider earns the discount by
 * declaring that it drops the blocks.
 */
export interface EstimateOptions {
  /** False when the provider strips reasoning before sending — which is every
   *  provider here except Anthropic. Measured over this machine's archive,
   *  reasoning is 62% of everything the transcript holds, 199k tokens against
   *  123k for every tool result put together, so counting what is never sent
   *  made the compactor believe a chat was up to 2.5x fuller than it was. */
  countThinking?: boolean;
}

export function estimateMessageTokens(
  messages: Message[],
  tokenize: TokenizeFn,
  opts?: EstimateOptions
): number {
  let total = 0;
  for (const msg of messages) {
    total += 3; // message envelope
    if (typeof msg.content === 'string') {
      total += tokenize(msg.content);
    } else {
      for (const block of msg.content) {
        total += estimateContentBlockTokens(block, tokenize, opts);
      }
    }
  }
  return total;
}

/**
 * Estimate tokens for a single ContentBlock. Handles all canonical block
 * types including tool_use (JSON-serialised input), tool_result, and thinking.
 */
export function estimateContentBlockTokens(
  block: ContentBlock,
  tokenize: TokenizeFn,
  opts?: EstimateOptions
): number {
  switch (block.type) {
    case 'text':
      return tokenize(block.text);

    case 'thinking':
      // Zero when the provider strips it. `buildOpenAiMessages` keeps `text`
      // blocks and `tool_calls` and nothing else, so on every provider in this
      // app but Anthropic these bytes are never sent and never billed.
      return opts?.countThinking === false ? 0 : tokenize(block.text);

    // The same fixed estimate a tool_result's image gets. A real count
    // depends on the model's tiler and the image's dimensions, neither of
    // which is here; what matters is that an attachment is not counted as
    // nothing while it is the largest thing in the message.
    case 'image':
      return 85;

    case 'tool_use':
      // Name + JSON-encoded input. Add 4 tokens for the structural overhead
      // (type tag, id, name field names).
      return (
        tokenize(block.name) +
        tokenize(JSON.stringify(block.input)) +
        4
      );

    case 'tool_result': {
      const contentTokens =
        typeof block.content === 'string'
          ? tokenize(block.content)
          : block.content.reduce((sum, c) => {
              if (c.type === 'text') return sum + tokenize(c.text);
              // Image blocks: use a fixed estimate — base64 source + type overhead.
              return sum + 85;
            }, 0);
      return contentTokens + 3; // tool_use_id + is_error overhead
    }
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function charFallback(charsPerToken: number): TokenizeFn {
  return (text) => Math.ceil(text.length / charsPerToken);
}
