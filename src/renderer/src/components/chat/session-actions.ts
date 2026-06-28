/**
 * Delete a chat session from the sidebar. If the deleted session is the one
 * currently open, also reset the live conversation back to a fresh empty
 * chat — deleting your current chat should drop you into a new one, not leave
 * the dead transcript on screen.
 *
 * The main process's `chat-sessions:delete` IPC handler already tears down
 * the agent and clears its `currentChatId` when the deleted chat is active
 * (and `ensureChatSession` re-creates + broadcasts a fresh session on the
 * next message), so the renderer only has to clear the visible transcript
 * (`resetChat`) and drop the sidebar row (`removeSession`).
 */
export interface DeleteChatSessionDeps {
  /** Whether the session being deleted is the one currently displayed. */
  isActive: boolean;
  /** IPC call that deletes the session in the main process. */
  deleteSession: (id: string) => Promise<void>;
  /** Clears `useChat`'s turns/toolCalls — empties the chat area. */
  resetChat: () => void;
  /** Drops the session from `useChatSessions` (clearing `activeChatId` if it matched). */
  removeSession: (id: string) => void;
}

export async function deleteChatSession(id: string, deps: DeleteChatSessionDeps): Promise<void> {
  await deps.deleteSession(id);
  if (deps.isActive) deps.resetChat();
  deps.removeSession(id);
}
