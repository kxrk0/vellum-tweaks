import type { ChatSession } from '@shared/types';

/**
 * Which chats the sidebar's flat "Chats" section shows.
 *
 * A chat is filed under a project by `workspaceId`. Two cases have no project
 * row to nest under and must therefore appear here, or they are invisible in
 * the UI while still sitting in the database:
 *   - project-less chats (`workspaceId` empty — the canonical no-repo id)
 *   - chats whose project was deleted (the id no longer matches any project)
 *
 * Archived chats never appear (background-task transcripts live there).
 */
export function standaloneSessions(
  sessions: readonly ChatSession[],
  knownWorkspaceIds: ReadonlySet<string>
): ChatSession[] {
  return sessions
    .filter(
      (sess) => !sess.archived && (!sess.workspaceId || !knownWorkspaceIds.has(sess.workspaceId))
    )
    .sort((a, b) => b.updated - a.updated);
}
