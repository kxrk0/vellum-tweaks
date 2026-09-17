import type { SecretStore } from '../secrets';
import type { ProviderId } from '@shared/types';
import { resolveFastModel } from '../providers/fast-model';
import { streamWithRetry } from '../providers/retry';
import { logger } from '../core/logger';

/**
 * Fast-model re-anchoring for failed SEARCH/REPLACE blocks (Cursor's
 * "apply model" idea, scoped to the failure path only).
 *
 * When a SEARCH block misses both the literal and the whitespace-tolerant
 * match, the block is usually *almost* right — stale by one refactor, a
 * changed comment, shifted indentation the fuzzy pass couldn't bridge. A
 * cheap model looking at the real file region can repair the anchor far
 * more often than not, which turns a dead tool-loop iteration (error →
 * model re-reads → retries) into a single successful call.
 *
 * Safety properties:
 *  - Only the SEARCH text is repaired; the REPLACE payload is untouched.
 *  - The repaired anchor must appear verbatim in the current content or it
 *    is discarded — the fast model cannot invent an edit site.
 *  - The resulting diff still goes through the normal approval queue, so
 *    a bad re-anchor is visible before anything hits disk.
 */

const REANCHOR_SYSTEM = [
  'You repair a failed SEARCH anchor for a precise code edit.',
  'You are given a region of the real file, the SEARCH text that failed to match, and the intended replacement (context only).',
  'Find the text in the region the author clearly intended to target and output it EXACTLY as it appears in the region — byte for byte, including indentation and blank lines.',
  'Output ONLY that corrected search text. No code fences, no commentary, no leading/trailing prose.',
  'If the intended target is not present in the region, output exactly: NO_MATCH',
].join('\n');

const MAX_REANCHOR_BLOCKS_PER_CALL = 3;
const REGION_RADIUS_LINES = 60;
const WHOLE_FILE_LINE_CAP = 500;
const SEARCH_CHAR_CAP = 4000;

function normalize(s: string): string {
  return s.replace(/[ \t]+/g, ' ').trim();
}

/**
 * Pick the file region most likely to contain the intended target: scan the
 * failed SEARCH's lines for one that (normalized) appears in the file, and
 * window around the first hit. Falls back to the whole file when it is small.
 */
function pickRegion(content: string, failedSearch: string): string | null {
  const fileLines = content.split('\n');
  const searchLines = failedSearch
    .split('\n')
    .map(normalize)
    .filter((l) => l.length >= 4);

  for (const target of searchLines) {
    const idx = fileLines.findIndex((l) => {
      const n = normalize(l);
      return n === target || (target.length >= 12 && n.includes(target));
    });
    if (idx !== -1) {
      const start = Math.max(0, idx - REGION_RADIUS_LINES);
      const end = Math.min(fileLines.length, idx + REGION_RADIUS_LINES);
      return fileLines.slice(start, end).join('\n');
    }
  }

  return fileLines.length <= WHOLE_FILE_LINE_CAP ? content : null;
}

function stripFences(s: string): string {
  return s
    .replace(/^```[a-z]*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/i, '')
    .replace(/^\r?\n/, '')
    .replace(/\r?\n$/, '');
}

export interface ReanchorContext {
  secrets: SecretStore;
  /**
   * The provider this session runs on. `resolveFastModel` tries Haiku, then
   * gpt-4o-mini, then the cheapest dependable model on THIS provider — and
   * that last step is the only one that fires on a setup with neither
   * Anthropic nor OpenAI configured.
   *
   * This used to be the literal `'anthropic'`, which made all three steps ask
   * for a key the machine does not have. Measured, this user is exactly that
   * case (100% Ollama Cloud + OpenRouter), so re-anchoring returned null
   * before it did anything, on every call, silently. Every other call site of
   * `resolveFastModel` already passes the real provider; this was the one
   * that did not.
   */
  providerId?: ProviderId;
  signal?: AbortSignal;
}

/**
 * Attempt to repair one failed SEARCH block. Returns the corrected anchor
 * (guaranteed to appear verbatim in `content`) or null.
 */
export async function reanchorSearch(
  content: string,
  failedSearch: string,
  replace: string,
  ctx: ReanchorContext,
): Promise<string | null> {
  if (failedSearch.length === 0 || failedSearch.length > SEARCH_CHAR_CAP) return null;

  // No providerId wired: steps 1 and 2 (Haiku, gpt-4o-mini) still run; only
  // the provider-specific fallback is unavailable, which is the old behaviour
  // rather than a worse one.
  const fast = await resolveFastModel(ctx.secrets, ctx.providerId ?? 'anthropic');
  if (!fast) return null;

  const region = pickRegion(content, failedSearch);
  if (!region) return null;

  const user = [
    'FILE REGION:',
    '<<<REGION',
    region,
    'REGION>>>',
    '',
    'FAILED SEARCH TEXT:',
    '<<<SEARCH',
    failedSearch,
    'SEARCH>>>',
    '',
    'INTENDED REPLACEMENT (context only — do NOT output this):',
    '<<<REPLACE',
    replace.slice(0, 800),
    'REPLACE>>>',
  ].join('\n');

  try {
    const stream = streamWithRetry(() =>
      fast.fastProvider.stream(
        {
          model: fast.fastModel,
          system: REANCHOR_SYSTEM,
          messages: [{ role: 'user', content: user }],
          tools: [],
          maxTokens: 1500,
          temperature: 0,
          signal: ctx.signal,
        },
        fast.fastApiKey,
      ),
    );
    const parts: string[] = [];
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta' && chunk.text) parts.push(chunk.text);
    }
    const raw = parts.join('');
    if (!raw || raw.trim() === 'NO_MATCH') return null;

    const cleaned = stripFences(raw);
    if (!cleaned || cleaned === failedSearch) return null;
    // Hard verbatim guarantee — the model cannot pick an edit site that
    // does not literally exist.
    if (!content.includes(cleaned)) return null;
    return cleaned;
  } catch (err) {
    logger.warn('[reanchor] fast-model repair failed:', err);
    return null;
  }
}

export { MAX_REANCHOR_BLOCKS_PER_CALL };
