import type { AuditLLMRequest } from './types';

/**
 * What the request log says, folded into numbers a person can read.
 *
 * `LLMAuditLog` has recorded every outbound call since it was built —
 * provider, model, tokens, what the provider said about its own cache, and
 * the normalised shape of whatever went wrong — and `llm-audit:list` sat in
 * `KNOWN_DOORLESS`: a handler, a preload bridge and a `host.ts` mirror, with
 * nothing on screen calling any of it. `/pulse` shows an hour of totals; the
 * log itself could only be read by opening the JSONL by hand.
 *
 * Pure, and in `shared`, because the interesting facts are arithmetic over
 * records rather than a view: the input-to-output ratio this harness is
 * shaped by, how much of the prompt a provider served from its cache, and
 * which model is failing.
 */

export interface ModelDigest {
  model: string;
  provider: string;
  calls: number;
  failed: number;
}

export interface AuditDigest {
  count: number;
  /** Oldest and newest timestamps seen, so a number has a period. */
  from: number | null;
  to: number | null;
  inputTokens: number;
  outputTokens: number;
  /** input ÷ output, or null when nothing was counted either side. */
  ratio: number | null;
  /** Cached tokens ÷ input tokens, over the records that ANSWERED about
   *  caching. Null when none did. */
  cacheShare: number | null;
  /** Records whose provider said nothing about caching — not a miss. */
  cacheSilent: number;
  /** Records carrying no token counts at all: a usage chunk that never
   *  arrived, not a free request. */
  noUsage: number;
  failed: number;
  /** Failure shapes, commonest first. Shapes GROUP — forty sockets
   *  resetting is one fact. */
  shapes: Array<{ shape: string; count: number }>;
  /** Models by failure RATE first: the one you use most is the one you
   *  already trust, so the one failing is the one worth seeing. */
  models: ModelDigest[];
}

export function digestRequests(records: readonly AuditLLMRequest[]): AuditDigest {
  const empty: AuditDigest = {
    count: 0,
    from: null,
    to: null,
    inputTokens: 0,
    outputTokens: 0,
    ratio: null,
    cacheShare: null,
    cacheSilent: 0,
    noUsage: 0,
    failed: 0,
    shapes: [],
    models: [],
  };
  if (records.length === 0) return empty;

  let inputTokens = 0;
  let outputTokens = 0;
  let cached = 0;
  let cacheAnsweredInput = 0;
  let cacheSilent = 0;
  let noUsage = 0;
  let failed = 0;
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  const shapes = new Map<string, number>();
  const models = new Map<string, ModelDigest>();

  for (const r of records) {
    if (typeof r.ts === 'number') {
      from = Math.min(from, r.ts);
      to = Math.max(to, r.ts);
    }

    const input = r.inputTokens ?? 0;
    const output = r.outputTokens ?? 0;
    inputTokens += input;
    outputTokens += output;
    if (r.inputTokens === undefined && r.outputTokens === undefined) noUsage += 1;

    if (r.cacheReadTokens === undefined) {
      cacheSilent += 1;
    } else {
      cached += r.cacheReadTokens;
      cacheAnsweredInput += input;
    }

    const broke = r.status === 'error';
    if (broke) {
      failed += 1;
      const shape = r.errorShape ?? r.errorKind ?? 'unknown';
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
    }

    const key = `${r.provider}/${r.model}`;
    const seen = models.get(key);
    if (seen) {
      seen.calls += 1;
      if (broke) seen.failed += 1;
    } else {
      models.set(key, { model: r.model, provider: r.provider, calls: 1, failed: broke ? 1 : 0 });
    }
  }

  return {
    count: records.length,
    from: Number.isFinite(from) ? from : null,
    to: Number.isFinite(to) ? to : null,
    inputTokens,
    outputTokens,
    ratio: outputTokens > 0 ? inputTokens / outputTokens : inputTokens > 0 ? Infinity : null,
    cacheShare: cacheAnsweredInput > 0 ? cached / cacheAnsweredInput : null,
    cacheSilent,
    noUsage,
    failed,
    shapes: [...shapes]
      .map(([shape, count]) => ({ shape, count }))
      .sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape)),
    models: [...models.values()].sort(
      (a, b) => b.failed / b.calls - a.failed / a.calls || b.calls - a.calls
    ),
  };
}
