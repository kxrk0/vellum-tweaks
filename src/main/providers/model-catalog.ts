/**
 * model-catalog — model metadata pulled from a live catalogue instead of
 * typed by hand.
 *
 * Every direct provider's `/models` endpoint answers with `{id, object,
 * owned_by}` and nothing else: no context window, no price, no capability
 * flags. DeepSeek's documentation says so in as many words, and OpenAI,
 * Groq and the rest are the same. So the ids have always been live while the
 * facts about them were a hand-written table — and a hand-written table goes
 * stale silently. DeepSeek's sat for months naming `deepseek-chat` and
 * `deepseek-reasoner`, both retired, while the two models that actually
 * answer arrived through the unknown-model fallback wearing a 32 K window
 * and a price of zero.
 *
 * OpenRouter publishes the missing half for ~500 models at
 * `/api/v1/models`, needs no key, and gives context length, both prices,
 * `supported_parameters` and input modalities. It is the one place this
 * information exists in machine-readable form for models we do not serve
 * ourselves. So: the catalogue is consulted first, and a model it does not
 * carry falls back to the provider's static table, unchanged.
 *
 * Matching is deliberately strict, because a wrong match shows a wrong price
 * rather than failing loudly:
 *
 *  - the vendor-qualified id (`deepseek/deepseek-flash` for DeepSeek's
 *    `deepseek-flash`) when the provider has a known vendor prefix, else
 *  - a suffix that is UNIQUE across the whole catalogue.
 *
 * Variant ids (`:free`, `:nitro`, `:extended`) are excluded from the index:
 * they are the same model at a different price, so letting one match would
 * put a free tier's zero on a paid route.
 */

import type { ModelMetadata, ProviderId } from './types';

const CATALOG_URL = 'https://openrouter.ai/api/v1/models';
const FETCH_TIMEOUT_MS = 6_000;
/** A day. Prices move on release announcements, not on the hour. */
const TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_FILE = 'model-catalog.json';

/** What the catalogue can tell us that a bare `/models` list cannot. */
export interface CatalogEntry {
  contextWindow: number;
  maxOutputTokens?: number;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  supportsFunctionCalling: boolean;
  supportsVision: boolean;
}

/**
 * The vendor prefix a direct provider's models carry in OpenRouter's
 * namespace. Only providers whose own ids map one-to-one are listed — Groq
 * and Ollama serve other vendors' weights under their own names, so they go
 * through the unique-suffix path instead of claiming a prefix that would
 * mismatch.
 */
const VENDOR_PREFIX: Partial<Record<ProviderId, string>> = {
  deepseek: 'deepseek',
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
};

interface RawCatalogModel {
  id?: unknown;
  context_length?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown };
  top_provider?: { max_completion_tokens?: unknown };
  supported_parameters?: unknown;
  architecture?: { input_modalities?: unknown };
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export function parseCatalog(raw: unknown[]): Map<string, CatalogEntry> {
  const byId = new Map<string, CatalogEntry>();
  // How many ids share each suffix. A suffix seen twice is ambiguous and is
  // dropped from the suffix index entirely rather than resolved by guess.
  const suffixCount = new Map<string, number>();
  const suffixFirst = new Map<string, string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as RawCatalogModel;
    if (typeof m.id !== 'string' || !m.id) continue;
    // A variant route is the same weights at another price.
    if (m.id.includes(':')) continue;
    const context = num(m.context_length);
    if (context === undefined) continue;

    // OpenRouter prices per token; the rest of this app speaks per million.
    const prompt = num(m.pricing?.prompt);
    const completion = num(m.pricing?.completion);
    if (prompt === undefined || completion === undefined) continue;

    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    const modalities = Array.isArray(m.architecture?.input_modalities)
      ? (m.architecture.input_modalities as unknown[])
      : [];

    byId.set(m.id, {
      contextWindow: context,
      maxOutputTokens: num(m.top_provider?.max_completion_tokens),
      inputCostPerMTok: prompt * 1_000_000,
      outputCostPerMTok: completion * 1_000_000,
      supportsFunctionCalling: params.includes('tools'),
      supportsVision: modalities.includes('image'),
    });

    const slash = m.id.indexOf('/');
    if (slash > 0) {
      const suffix = m.id.slice(slash + 1);
      suffixCount.set(suffix, (suffixCount.get(suffix) ?? 0) + 1);
      if (!suffixFirst.has(suffix)) suffixFirst.set(suffix, m.id);
    }
  }

  // Fold the unambiguous suffixes in under their bare name so a direct
  // provider's id can find them.
  for (const [suffix, count] of suffixCount) {
    if (count !== 1) continue;
    if (byId.has(suffix)) continue; // never shadow a real id
    const full = suffixFirst.get(suffix)!;
    const entry = byId.get(full);
    if (entry) byId.set(suffix, entry);
  }
  return byId;
}

/* ------------------------------------------------------------------ */
/* Fetch + cache                                                       */
/* ------------------------------------------------------------------ */

interface CacheShape {
  fetchedAt: number;
  data: unknown[];
}

let memo: { fetchedAt: number; index: Map<string, CatalogEntry> } | null = null;
let inFlight: Promise<Map<string, CatalogEntry>> | null = null;

/** The cache file path, or null when there is no Electron app around it
 *  (tests, the CLI's stubbed runtime) — the catalogue then lives in memory
 *  for the life of the process, which is correct for a one-shot run. */
async function cachePath(): Promise<string | null> {
  try {
    const { app } = await import('electron');
    const path = await import('node:path');
    return path.join(app.getPath('userData'), CACHE_FILE);
  } catch {
    return null;
  }
}

async function readCache(): Promise<CacheShape | null> {
  const file = await cachePath();
  if (!file) return null;
  try {
    const fs = await import('node:fs/promises');
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as CacheShape;
    if (typeof parsed?.fetchedAt !== 'number' || !Array.isArray(parsed.data)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCache(data: unknown[]): Promise<void> {
  const file = await cachePath();
  if (!file) return;
  try {
    const fs = await import('node:fs/promises');
    await fs.writeFile(file, JSON.stringify({ fetchedAt: Date.now(), data } satisfies CacheShape));
  } catch {
    /* a cache that cannot be written is a slower start, not a failure */
  }
}

async function fetchCatalog(): Promise<unknown[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(CATALOG_URL, { signal: controller.signal });
    if (!res.ok) throw new Error(`catalogue responded ${res.status}`);
    const json = (await res.json()) as { data?: unknown[] };
    const data = json.data ?? [];
    if (data.length === 0) throw new Error('catalogue was empty');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The catalogue index, from memory, then disk, then the network. Never
 * throws: a catalogue that cannot be reached returns an empty index and
 * every caller falls back to its static table.
 */
export async function getCatalog(): Promise<Map<string, CatalogEntry>> {
  const fresh = (at: number): boolean => Date.now() - at < TTL_MS;
  if (memo && fresh(memo.fetchedAt)) return memo.index;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const cached = await readCache();
    if (cached && fresh(cached.fetchedAt)) {
      memo = { fetchedAt: cached.fetchedAt, index: parseCatalog(cached.data) };
      return memo.index;
    }
    try {
      const data = await fetchCatalog();
      await writeCache(data);
      memo = { fetchedAt: Date.now(), index: parseCatalog(data) };
      return memo.index;
    } catch {
      // A stale cache beats nothing: last week's context window is right and
      // last week's price is close, where an empty index is a $0.00 label.
      if (cached) {
        memo = { fetchedAt: cached.fetchedAt, index: parseCatalog(cached.data) };
        return memo.index;
      }
      return new Map<string, CatalogEntry>();
    }
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/** Drop every cached copy. Tests call this; nothing in the app does. */
export function resetCatalogCache(): void {
  memo = null;
  inFlight = null;
}

/* ------------------------------------------------------------------ */
/* Enrichment                                                          */
/* ------------------------------------------------------------------ */

export function lookupCatalogEntry(
  index: Map<string, CatalogEntry>,
  provider: ProviderId,
  modelId: string
): CatalogEntry | undefined {
  const prefix = VENDOR_PREFIX[provider];
  if (prefix) {
    const qualified = index.get(`${prefix}/${modelId}`);
    if (qualified) return qualified;
  }
  // An id that already carries a vendor (OpenRouter's own ids) or an
  // unambiguous bare suffix.
  return index.get(modelId);
}

/**
 * Fill in what the provider could not say. A field the provider DID state is
 * left alone — a hand-verified static entry outranks the catalogue, which is
 * how a model we know better than OpenRouter does keeps its own numbers. The
 * fallback entries, the ones that carry a zero price and a guessed window,
 * are exactly the ones this rewrites.
 */
export function enrichFromCatalog(
  models: ModelMetadata[],
  index: Map<string, CatalogEntry>,
  provider: ProviderId,
  known: ReadonlySet<string>
): ModelMetadata[] {
  if (index.size === 0) return models;
  return models.map((m) => {
    if (known.has(m.id)) return m;
    const entry = lookupCatalogEntry(index, provider, m.id);
    if (!entry) return m;
    return {
      ...m,
      contextWindow: entry.contextWindow,
      ...(entry.maxOutputTokens !== undefined ? { maxOutputTokens: entry.maxOutputTokens } : {}),
      inputCostPerMTok: entry.inputCostPerMTok,
      outputCostPerMTok: entry.outputCostPerMTok,
      supportsFunctionCalling: entry.supportsFunctionCalling,
      supportsVision: entry.supportsVision,
      freeTier: entry.inputCostPerMTok === 0 && entry.outputCostPerMTok === 0,
    };
  });
}
