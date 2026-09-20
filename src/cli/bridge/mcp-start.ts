/**
 * Starting MCP servers on a path that has exactly one turn.
 *
 * The REPL fires `void startAll()` and lets the servers arrive whenever they
 * arrive, because `agent.ts` assembles the tool list per turn and there will
 * be more turns. A one-shot run has none: a start still in flight when the
 * turn is built is a start that never arrives, so this path has to wait.
 *
 * Waiting flat is the other failure. Measured against the real manager:
 *
 *   local node stdio server        155 ms
 *   npx server, warm npm cache     ~955 ms
 *   npx server, cold (fetches)     5,200 ms
 *   a server that spawns and never answers `initialize`
 *                                  60,013 ms — the MCP SDK's own
 *                                  DEFAULT_REQUEST_TIMEOUT_MSEC
 *
 * and in the last case a healthy server's tools sat ready the whole minute,
 * because `startAll` is one `Promise.allSettled` over every server. So the
 * wait is bounded and the budget is a CEILING, not a delay — a healthy set
 * returns at its own speed.
 *
 * Nothing is cancelled when the budget is hit. `listTools()` reads the live
 * map, so a late server would simply join a later turn; on this path there is
 * none, which is why the caller is told rather than left to wonder why a tool
 * it configured is missing.
 */

/** Past the cold npx case (5,200 ms) with headroom, well under the SDK's 60 s. */
export const MCP_START_BUDGET_MS = 10_000;

/** What ended the wait. */
export type McpStartOutcome = 'settled' | 'budget';

interface StartableMcp {
  startAll(): Promise<void>;
}

export async function startMcpWithin(
  mcp: StartableMcp,
  budgetMs: number = MCP_START_BUDGET_MS
): Promise<McpStartOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<McpStartOutcome>((resolve) => {
    timer = setTimeout(() => resolve('budget'), budgetMs);
  });
  try {
    return await Promise.race([mcp.startAll().then((): McpStartOutcome => 'settled'), budget]);
  } finally {
    // The loser of the race must not hold the event loop: this command ends
    // by setting `process.exitCode` and returning, so a live timer would
    // delay every run by the whole budget after its work was done — the same
    // handle-accounting the background shells and the servers themselves cost
    // this path already. `clearTimeout` and not `unref`: the race always
    // settles before this function returns, so the handle can be REMOVED
    // rather than merely left unreferenced, and a guard that is reachable is
    // a guard a test can hold.
    if (timer) clearTimeout(timer);
  }
}
