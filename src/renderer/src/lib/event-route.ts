/**
 * Whose timeline an agent event belongs on.
 *
 * Main stamps every `chat:agent-event` with the chat it came from, and a chat
 * that is not the one on screen keeps streaming — parked by a switch, a new
 * chat, or a fleet task mirroring onto its transcript. Its events go to the
 * sidebar (the running dot, the hover preview), never into the timeline.
 *
 * The guard used to read `if (activeId && chatId !== activeId)`, so with no
 * chat on screen — right after "New chat", or on the welcome screen — the
 * `activeId &&` short-circuited and every running chat streamed into the
 * empty transcript as if it were the new conversation. No active chat means
 * no stamped event is the reader's; the new chat's own events arrive after
 * main has announced it, and by then it is the active one.
 *
 * Unstamped events (legacy paths) flow through as before.
 */
export function isBackgroundEvent(eventChatId: string | undefined, activeChatId: string | null): boolean {
  if (!eventChatId) return false;
  return eventChatId !== activeChatId;
}
