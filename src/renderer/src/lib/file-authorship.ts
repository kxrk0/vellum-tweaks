import type { AIWrite, FileAuthorship } from '@shared/types';
import { relativeTime } from './relative-time';

/**
 * Which conversations wrote a file.
 *
 * The transcripts have always known this and nothing could ask. The one door
 * that existed — `chat.getAIAuthorshipForFile` — returned a list of gutter
 * decorations all sitting on line 1, because a transcript records the path a
 * write went to and never the lines it landed on. What it can answer honestly
 * is the question actually worth asking of an agent: which conversation made
 * this file what it is, and when.
 */

export interface AuthorshipChat {
  chatId: string;
  title: string;
  model: string | null;
  writes: number;
  /** Epoch ms of the most recent write in this conversation. */
  lastTs: number;
}

/** Roll the per-call list up by conversation, newest conversation first. */
export function groupByChat(writes: AIWrite[]): AuthorshipChat[] {
  const byChat = new Map<string, AuthorshipChat>();
  for (const w of writes) {
    const seen = byChat.get(w.chatId);
    if (seen) {
      seen.writes += 1;
      if (w.ts > seen.lastTs) seen.lastTs = w.ts;
      continue;
    }
    byChat.set(w.chatId, {
      chatId: w.chatId,
      title: w.chatTitle,
      model: w.model,
      writes: 1,
      lastTs: w.ts
    });
  }
  return [...byChat.values()].sort((a, b) => b.lastTs - a.lastTs);
}

const CAVEAT =
  '_Only agent writes are counted. A hand edit, a `git checkout` or a patch applied outside a conversation leaves no transcript and so leaves no trace here._';

export function formatFileAuthorship(view: FileAuthorship, now: number = Date.now()): string {
  const heading = `# Who wrote \`${view.path}\``;

  // "Nothing to search" and "nothing found" are different answers and the
  // second one is a claim. Never print it when the first is what happened.
  if (!view.answered) {
    return [
      heading,
      '',
      'Nothing to search — no folder is open, so there is no project whose conversations to read.'
    ].join('\n');
  }

  const chats = groupByChat(view.writes);
  if (chats.length === 0) {
    return [
      heading,
      '',
      'No conversation in this project has written this file.',
      '',
      CAVEAT
    ].join('\n');
  }

  const total = view.writes.length;
  const lead =
    chats.length === 1
      ? `Written ${total} time${total === 1 ? '' : 's'} in one conversation.`
      : `Written ${total} times across ${chats.length} conversations.`;

  const lines = chats.map((c) => {
    const model = c.model ? ` · ${c.model}` : '';
    const n = `${c.writes} write${c.writes === 1 ? '' : 's'}`;
    return `- **${c.title}**${model} · ${n} · last ${relativeTime(c.lastTs, now)}`;
  });

  return [heading, '', lead, '', ...lines, '', CAVEAT].join('\n');
}
