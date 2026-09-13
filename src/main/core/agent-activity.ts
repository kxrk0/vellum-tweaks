/**
 * Whether an agent turn is running, for the things outside the chat that want
 * to say so.
 *
 * `ipc/chat.ts` is the only module that knows — it already maintains the set of
 * live chats for the sidebar. The Discord presence lives in `main/index.ts`,
 * which is 31 positional arguments away from `registerChatHandlers`, and
 * importing the presence singleton from `index.ts` would close a cycle
 * (`index` → `chat` → `index`). One listener in the middle costs less than
 * either, and follows the module-singleton the HTTP API already uses to reach
 * the chat dispatcher.
 */

export interface AgentActivity {
  /** At least one chat has a turn in flight. */
  working: boolean;
  /** The mode the active chat is running under, when one is. */
  mode: string | null;
}

let listener: ((activity: AgentActivity) => void) | null = null;
let last: AgentActivity = { working: false, mode: null };

/** Register the one consumer. A second call replaces the first. */
export function onAgentActivity(fn: (activity: AgentActivity) => void): void {
  listener = fn;
  fn(last);
}

/** Called whenever a turn starts or the last one ends. */
export function reportAgentActivity(activity: AgentActivity): void {
  if (activity.working === last.working && activity.mode === last.mode) return;
  last = activity;
  listener?.(activity);
}
