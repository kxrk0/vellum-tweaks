/**
 * Every embedding call is an outbound HTTP request, and until now not one of
 * them had a deadline or could be cancelled.
 *
 * That matters because `embed` sits on three paths that are not background
 * work:
 *   - `search_code` embeds the query before it searches, so a stalled provider
 *     holds an agent tool call open until the 60-minute wall clock; pressing
 *     stop did nothing, because the agent's abort signal stopped at this door.
 *   - `@codebase` and auto-context embed the user's own message in
 *     `ipc/chat.ts` BEFORE it is sent, so a stall there is an app that looks
 *     frozen with no message in flight.
 *   - the indexing pipeline checks a `cancelled` flag BETWEEN batches; the
 *     longest operation in that loop is this call, so a stall meant the flag
 *     was never read again and the index sat "running" for good.
 *
 * `embedSignal` gives a caller's own signal and a deadline as one signal, so
 * an embedder honours both without knowing which fired.
 */

/**
 * 30s. Measured, an OpenRouter batch of 100 chunks answers in ~0.9s
 * (CLAUDE.md, the openrouter embedder's own note), so this is thirty times the
 * observed cost of the largest batch any embedder here sends — long enough
 * that a slow provider still succeeds, short enough that a dead one does not
 * hold a user's keystroke.
 */
export const EMBED_TIMEOUT_MS = 30_000;

/**
 * The caller's signal and the deadline as one. Either aborts the request.
 *
 * A caller that passes nothing still gets the deadline — an embedder must not
 * be able to hang just because its caller had no signal to give.
 */
export function embedSignal(
  caller?: AbortSignal,
  timeoutMs: number = EMBED_TIMEOUT_MS
): AbortSignal {
  const deadline = AbortSignal.timeout(timeoutMs);
  return caller ? AbortSignal.any([caller, deadline]) : deadline;
}
