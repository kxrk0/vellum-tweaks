import type { ProviderId, ModeId } from '../types';

/**
 * The agent `vellum serve` dispatches into.
 *
 * A remote runner exists to be given work: `/remote <name> <task>` POSTs
 * `/v1/chat/send`, and `/remote-peek` reads the newest chat back. The CLI
 * passed `chatDispatcher: () => null`, so the send half answered
 * `503 chat dispatcher not ready` on every call — permanently, while the
 * peek half worked and had nothing to find.
 *
 * The agent was already built. `createAgentBridge` is what `vellum chat`
 * runs on; it carries `submit`, a persisted chat id and a shutdown. This is
 * the wrapper around it: pick a provider the way the REPL does, serialise
 * the turns, and let a server with no key still serve its read routes.
 */

/** The slice of `AgentBridge` a server needs. Narrow on purpose — the REPL's
 *  interface carries forty members and a dispatcher uses three. */
export interface ServeBridge {
  submit(text: string): Promise<void>;
  chatId: string | null;
  /** Subscribe to this agent's events; the return value unsubscribes.
   *  What `GET /v1/events` streams, so a dispatched turn can be watched
   *  instead of polled for. */
  on(fn: (e: unknown) => void): () => void;
  /** Stop the turn in flight. */
  abort(): void;
  /** The SpendManager this session rolls its usage up through, or null. */
  spend: unknown;
  /** The Agent's live deps, which this server's fleet tasks spread. */
  agentDeps(): Record<string, unknown>;
  shutdown(): Promise<void>;
}

export interface ServeAgentOptions {
  workspace: string;
  provider?: ProviderId;
  model?: string;
  mode?: ModeId;
}

export type ServeAgent =
  | {
      ok: true;
      /** Run one turn. Resolves when the turn ends, or when it failed. */
      dispatch(text: string): Promise<void>;
      /** The persisted chat `/remote-peek` will read back. */
      chatId: string | null;
      /** What `GET /v1/events` hands each watcher. */
      subscribe(fn: (e: unknown) => void): () => void;
      /** Stop the turn in flight. True when there was an agent to stop —
       *  which there always is here, and the caller still gets an answer
       *  rather than a silence. */
      abort(): boolean;
      /** What `GET /v1/spend` answers from. Null when the audit log could
       *  not be opened, which is the only reason this host would lack one. */
      spend: unknown;
      /** What a fleet task on this server inherits. */
      agentDeps(): Record<string, unknown>;
      /** What the banner says this server runs on. */
      label: string;
      shutdown(): Promise<void>;
    }
  | { ok: false; reason: string };

export async function createServeAgent(
  opts: ServeAgentOptions,
  makeBridge: (o: ServeAgentOptions & { provider: ProviderId; model: string }) => Promise<ServeBridge>
): Promise<ServeAgent> {
  if (!opts.provider || !opts.model) {
    return {
      ok: false,
      reason:
        'no provider resolved — pass --provider <id> --model <id>, or store a key with `vellum keys set`',
    };
  }

  let bridge: ServeBridge;
  try {
    bridge = await makeBridge({ ...opts, provider: opts.provider, model: opts.model });
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  // One bridge is one Agent, and `Agent.sendMessage` appends to one history.
  // The route answers 202 and drops the promise, so two clients can POST
  // inside a single turn; unserialised the second would interleave with the
  // first. The catch keeps a failed turn from poisoning the chain — it is one
  // failed request, not a dead server.
  let tail: Promise<void> = Promise.resolve();
  const dispatch = (text: string): Promise<void> => {
    const next = tail.then(() => bridge.submit(text)).catch(() => {});
    tail = next;
    return next;
  };

  return {
    ok: true,
    dispatch,
    chatId: bridge.chatId,
    subscribe: (fn) => bridge.on(fn),
    abort: () => {
      bridge.abort();
      return true;
    },
    spend: bridge.spend,
    agentDeps: () => bridge.agentDeps(),
    label: `${opts.provider}/${opts.model}${opts.mode ? ` (${opts.mode} mode)` : ''}`,
    shutdown: () => bridge.shutdown(),
  };
}
