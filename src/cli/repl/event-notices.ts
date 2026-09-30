/**
 * The agent events the REPL has to say something about.
 *
 * `App.handleAgentEvent` is a switch over `AgentEvent`, and its `default`
 * drops whatever it does not name. That is right for the events with a live
 * surface of their own — `tool-use-start` becomes a row when the tool runs,
 * `token-usage` is for `vellum task --json` — and it was wrong for two:
 *
 *  - `failover`. The turn died on a transient provider error and the agent
 *    swapped to the fallback provider and re-streamed the same turn.
 *    `vellum chat` WIRES that fallback out of CLI prefs
 *    (`vellum config set failoverProvider/failoverModel`), so this really
 *    fires here — and with nothing reading it, the rest of the answer came
 *    from a different provider, billed to a different key, with nothing on
 *    screen saying so. The desktop pins a notice on the turn it happened in.
 *  - `user-injected`. The harness nudged the model to continue after a
 *    `max_tokens` cutoff or a salvaged mid-stream error. The desktop renders
 *    it as a centred system note and never as a user bubble, because the user
 *    did not say it. In the REPL the turn simply carried on unexplained.
 *
 * Both are per-RUN facts, not settings: `failoverDone` resets each turn, so
 * the next turn goes back to the configured provider. That is why this is a
 * notice in the scrollback and not a change to the status line, which names
 * what the NEXT turn will use and is still right.
 *
 * Pure, and its own module, because `App.ts` builds an ink component that a
 * test cannot construct — the same reason `run-fold.mjs` and `code-search.ts`
 * were lifted out of their callers.
 */

import type { AgentEvent } from '../../main/agent/agent';

/** A line for the REPL's frozen scrollback. Mirrors App.ts's `notice` item. */
export interface EventNotice {
  kind: 'notice';
  id: string;
  text: string;
  color?: string;
}

/** Longest injected text replayed verbatim; past this it is clipped. */
const MAX_INJECTED_CHARS = 200;

let seq = 0;

/**
 * The notice an event deserves, or null when it already has a surface.
 *
 * Returning null for everything else is deliberate rather than defensive: an
 * event that the switch renders itself must not also produce a line here, or
 * the REPL prints it twice.
 */
export function noticeForEvent(event: AgentEvent): EventNotice | null {
  switch (event.type) {
    case 'failover':
      return {
        kind: 'notice',
        id: `failover-${Date.now().toString(36)}-${seq++}`,
        text: `(provider error — switched to ${event.providerName} / ${event.model} for the rest of this turn)`,
        color: 'yellow',
      };
    case 'context-compacted':
      return {
        kind: 'notice',
        id: `compacted-${Date.now().toString(36)}-${seq++}`,
        text:
          event.kind === 'summarised'
            ? `(context: older turns summarised, ${event.beforeTokens} → ${event.afterTokens} tokens; last ${event.keptTurns} kept)`
            : `(context: old tool output cleared, ${event.beforeTokens} → ${event.afterTokens} tokens${event.forgottenFiles ? `; ${event.forgottenFiles} files to read again before editing` : ''})`,
        color: 'gray',
      };
    case 'user-injected': {
      const text =
        event.text.length > MAX_INJECTED_CHARS
          ? `${event.text.slice(0, MAX_INJECTED_CHARS)}…`
          : event.text;
      return {
        kind: 'notice',
        id: `auto-${Date.now().toString(36)}-${seq++}`,
        text: `(auto) ${text}`,
        color: 'gray',
      };
    }
    default:
      return null;
  }
}
