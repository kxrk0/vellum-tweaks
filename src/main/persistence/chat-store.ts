import Database from 'better-sqlite3';
import * as crypto from 'node:crypto';
import type { Message } from '../providers/types';
import type { AgentPlan } from '@shared/types';
import { extractTextFromBlocks } from './db';

/**
 * Strip FTS5 operator characters (`"`, `*`, `(`, `)`, `-`, `+`, `^`) and
 * control bytes so users can't accidentally trigger advanced queries
 * (or break the prepared statement with an unclosed quote). The result
 * runs straight through `messages_fts MATCH ?` as a phrase prefix.
 */
function sanitiseFtsQuery(query: string): string {
  // eslint-disable-next-line no-control-regex
  return query
    .replace(/[\x00-\x1f"*()+^-]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export interface ChatSession {
  id: string;
  workspaceId: string;
  title: string;
  created: number;
  updated: number;
  provider?: string;
  model?: string;
  mode?: string;
  messageCount: number;
  archived: boolean;
}

export interface AIAuthorshipEntry {
  line: number;
  sessionId: string;
  turnIndex: number;
  model: string;
  confidence?: number;
}

interface ChatRow {
  id: string;
  workspace_id: string;
  title: string;
  created: number;
  updated: number;
  provider: string | null;
  model: string | null;
  mode: string | null;
  message_count: number;
  archived: number;
}

interface MessageRow {
  id: number;
  chat_id: string;
  role: string;
  content_blocks: string;
  ts: number;
}

/** True when a stored `content_blocks` JSON array contains any tool_use block. */
function blocksHaveToolUse(contentBlocks: string): boolean {
  try {
    const blocks: unknown = JSON.parse(contentBlocks);
    return Array.isArray(blocks) && blocks.some((b) => (b as { type?: string })?.type === 'tool_use');
  } catch {
    return false;
  }
}

/** True when a stored `content_blocks` JSON array is non-empty and made up
 *  entirely of tool_result blocks — the agent loop's reply to a tool-use turn. */
function blocksAreAllToolResult(contentBlocks: string): boolean {
  try {
    const blocks: unknown = JSON.parse(contentBlocks);
    return (
      Array.isArray(blocks) &&
      blocks.length > 0 &&
      blocks.every((b) => (b as { type?: string })?.type === 'tool_result')
    );
  } catch {
    return false;
  }
}

/** Derive a workspace id from the absolute workspace path — mirrors MemoryStore's slug pattern. */
export function workspaceIdFromPath(absolutePath: string): string {
  return crypto.createHash('sha1').update(absolutePath).digest('hex').slice(0, 12);
}

function rowToSession(row: ChatRow): ChatSession {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    created: row.created,
    updated: row.updated,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    mode: row.mode ?? undefined,
    messageCount: row.message_count,
    archived: row.archived === 1
  };
}

export class ChatPersistence {
  private readonly stmtCreateChat: Database.Statement;
  private readonly stmtListChats: Database.Statement;
  private readonly stmtListAllChats: Database.Statement;
  private readonly stmtGetChat: Database.Statement;
  private readonly stmtUpdateChat: Database.Statement;
  private readonly stmtDeleteChat: Database.Statement;
  private readonly stmtSetArchived: Database.Statement;
  private readonly stmtAppendMessage: Database.Statement;
  private readonly stmtTouchUpdated: Database.Statement;
  private readonly stmtLoadHistory: Database.Statement;
  private readonly stmtListMessagesUpTo: Database.Statement;
  private readonly stmtListMessagesAfter: Database.Statement;
  private readonly stmtTruncateAfter: Database.Statement;
  private readonly stmtFtsInsert: Database.Statement;
  private readonly stmtFtsRankedChatIds: Database.Statement;
  private readonly stmtFtsSnippet: Database.Statement;
  private readonly stmtUiMetaUpsert: Database.Statement;
  private readonly stmtUiMetaLoad: Database.Statement;
  private readonly stmtUiMetaDelete: Database.Statement;
  private readonly stmtCountAssistantRows: Database.Statement;

  constructor(private db: Database.Database) {
    this.stmtCreateChat = db.prepare(`
      INSERT INTO chats (id, workspace_id, title, created, updated, provider, model, mode)
      VALUES (@id, @workspaceId, @title, @now, @now, NULL, NULL, NULL)
    `);

    this.stmtListChats = db.prepare(`
      SELECT c.*, COUNT(m.id) AS message_count
      FROM chats c
      LEFT JOIN messages m ON m.chat_id = c.id
      WHERE c.workspace_id = ?
      GROUP BY c.id
      ORDER BY c.updated DESC
      LIMIT ?
    `);

    this.stmtListAllChats = db.prepare(`
      SELECT c.*, COUNT(m.id) AS message_count
      FROM chats c
      LEFT JOIN messages m ON m.chat_id = c.id
      GROUP BY c.id
      ORDER BY c.updated DESC
      LIMIT ?
    `);

    this.stmtGetChat = db.prepare(`
      SELECT c.*, COUNT(m.id) AS message_count
      FROM chats c
      LEFT JOIN messages m ON m.chat_id = c.id
      WHERE c.id = ?
      GROUP BY c.id
    `);

    this.stmtUpdateChat = db.prepare(`
      UPDATE chats
      SET title = COALESCE(@title, title),
          provider = COALESCE(@provider, provider),
          model = COALESCE(@model, model),
          mode = COALESCE(@mode, mode),
          updated = @now
      WHERE id = @id
    `);

    this.stmtDeleteChat = db.prepare(`DELETE FROM chats WHERE id = ?`);

    this.stmtSetArchived = db.prepare(`UPDATE chats SET archived = @archived WHERE id = @id`);

    this.stmtAppendMessage = db.prepare(`
      INSERT INTO messages (chat_id, role, content_blocks, ts)
      VALUES (@chatId, @role, @contentBlocks, @ts)
    `);

    this.stmtTouchUpdated = db.prepare(`
      UPDATE chats SET updated = ? WHERE id = ?
    `);

    this.stmtLoadHistory = db.prepare(`
      SELECT * FROM messages WHERE chat_id = ? ORDER BY ts ASC, id ASC
    `);

    this.stmtListMessagesUpTo = db.prepare(`
      SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY ts ASC, id ASC
    `);

    this.stmtListMessagesAfter = db.prepare(`
      SELECT * FROM messages WHERE chat_id = ? AND id > ? ORDER BY ts ASC, id ASC
    `);

    this.stmtTruncateAfter = db.prepare(`
      DELETE FROM messages WHERE chat_id = ? AND id > ?
    `);

    // FTS5 sync — populated immediately after every appendMessage so
    // sidebar search and `/find` see new content without waiting for
    // the next migration backfill.
    this.stmtFtsInsert = db.prepare(`
      INSERT INTO messages_fts(rowid, chat_id, role, body) VALUES (?, ?, ?, ?)
    `);
    // Rank by MIN(rank) per chat — bm25 ranks lower=better, MIN picks the
    // best matching message per session.
    this.stmtFtsRankedChatIds = db.prepare(`
      SELECT chat_id, MIN(rank) AS min_rank
      FROM messages_fts
      WHERE messages_fts MATCH ?
      GROUP BY chat_id
      ORDER BY min_rank ASC
      LIMIT ?
    `);
    this.stmtFtsSnippet = db.prepare(`
      SELECT snippet(messages_fts, 2, '<mark>', '</mark>', '…', 16) AS snippet
      FROM messages_fts
      WHERE chat_id = ? AND messages_fts MATCH ?
      ORDER BY rank ASC
      LIMIT 1
    `);

    this.stmtUiMetaUpsert = db.prepare(`
      INSERT OR REPLACE INTO ui_meta (chat_id, scope, key, payload)
      VALUES (?, ?, ?, ?)
    `);
    this.stmtUiMetaLoad = db.prepare(`
      SELECT scope, key, payload FROM ui_meta WHERE chat_id = ?
    `);
    this.stmtUiMetaDelete = db.prepare(`DELETE FROM ui_meta WHERE chat_id = ?`);
    this.stmtCountAssistantRows = db.prepare(`
      SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'assistant'
    `);
  }

  createChat(workspaceId: string, title = 'New chat'): ChatSession {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.stmtCreateChat.run({ id, workspaceId, title, now });
    return {
      id,
      workspaceId,
      title,
      created: now,
      updated: now,
      messageCount: 0,
      archived: false
    };
  }

  listAllChats(limit = 200): ChatSession[] {
    const rows = this.stmtListAllChats.all(limit) as ChatRow[];
    return rows.map(rowToSession);
  }

  listChats(workspaceId: string, limit = 100): ChatSession[] {
    const rows = this.stmtListChats.all(workspaceId, limit) as ChatRow[];
    return rows.map(rowToSession);
  }

  getChat(id: string): ChatSession | null {
    const row = this.stmtGetChat.get(id) as ChatRow | undefined;
    return row ? rowToSession(row) : null;
  }

  updateChat(
    id: string,
    patch: Partial<Pick<ChatSession, 'title' | 'provider' | 'model' | 'mode'>>
  ): void {
    this.stmtUpdateChat.run({
      id,
      title: patch.title ?? null,
      provider: patch.provider ?? null,
      model: patch.model ?? null,
      mode: patch.mode ?? null,
      now: Date.now()
    });
  }

  deleteChat(id: string): void {
    this.stmtDeleteChat.run(id);
    // No FK on ui_meta (it must survive schema drift on old DBs) — sweep
    // its rows alongside the chat explicitly.
    try {
      this.stmtUiMetaDelete.run(id);
    } catch {
      // Never let replay-metadata cleanup break chat deletion.
    }
  }

  /** Persist a renderer-only replay payload (proof chips, tool displays).
   *  INSERT OR REPLACE so later rounds overwrite earlier ones — matching
   *  the live reducer, where a newer verify pass replaces the chips. */
  saveUiMeta(chatId: string, scope: 'tool' | 'turn' | 'plan', key: string, payload: unknown): void {
    try {
      this.stmtUiMetaUpsert.run(chatId, scope, key, JSON.stringify(payload));
    } catch {
      // Best-effort: UI replay metadata must never break the agent loop.
    }
  }

  loadUiMeta(chatId: string): Array<{ scope: string; key: string; payload: unknown }> {
    try {
      const rows = this.stmtUiMetaLoad.all(chatId) as Array<{
        scope: string;
        key: string;
        payload: string;
      }>;
      const out: Array<{ scope: string; key: string; payload: unknown }> = [];
      for (const r of rows) {
        try {
          out.push({ scope: r.scope, key: r.key, payload: JSON.parse(r.payload) });
        } catch {
          // Skip one corrupted row rather than dropping all metadata.
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * The chat's current task plan, or null if it never had one.
   *
   * A plan outlives the turn that wrote it: the model resends the whole thing
   * on every `update_plan` call, so the last write is the truth, and the user
   * should still see where the work stands after switching sessions or
   * restarting. Stored under the ui_meta `plan` scope — one row per chat,
   * overwritten in place.
   */
  loadPlan(chatId: string): AgentPlan | null {
    for (const row of this.loadUiMeta(chatId)) {
      if (row.scope === 'plan' && row.key === 'current') return row.payload as AgentPlan;
    }
    return null;
  }

  /** Number of assistant rows stored for a chat — the ordinal key the
   *  verify persistence uses to pin chips to the turn they belong to. */
  countAssistantRows(chatId: string): number {
    try {
      return (this.stmtCountAssistantRows.get(chatId) as { n: number }).n;
    } catch {
      return 0;
    }
  }

  setArchived(id: string, archived: boolean): void {
    this.stmtSetArchived.run({ id, archived: archived ? 1 : 0 });
  }

  appendMessage(
    chatId: string,
    role: 'user' | 'assistant',
    contentBlocks: string | object
  ): void {
    const ts = Date.now();
    const blocksJson = JSON.stringify(contentBlocks);
    const result = this.stmtAppendMessage.run({
      chatId,
      role,
      contentBlocks: blocksJson,
      ts
    });
    this.stmtTouchUpdated.run(ts, chatId);
    // Mirror into FTS so search sees this turn immediately.
    try {
      const body = extractTextFromBlocks(blocksJson);
      if (body) {
        this.stmtFtsInsert.run(result.lastInsertRowid, chatId, role, body);
      }
    } catch {
      // FTS hiccup must never break the chat write path.
    }
  }

  /**
   * Full-text search over assistant + user text. Sanitises the query for
   * FTS5 (strips control chars + special operators we don't want users to
   * accidentally invoke), and returns up to `limit` distinct chat_ids
   * with a snippet for context.
   */
  searchChats(query: string, limit = 30): Array<{ chatId: string; snippet: string }> {
    const sanitised = sanitiseFtsQuery(query);
    if (sanitised.length < 2) return [];
    try {
      const ranked = this.stmtFtsRankedChatIds.all(sanitised, limit) as Array<{
        chat_id: string;
        min_rank: number;
      }>;
      return ranked.map((r) => {
        const snip = this.stmtFtsSnippet.get(r.chat_id, sanitised) as
          | { snippet: string }
          | undefined;
        return { chatId: r.chat_id, snippet: snip?.snippet ?? '' };
      });
    } catch {
      // Malformed FTS query (e.g. unclosed quote) — return empty rather
      // than throwing into the renderer.
      return [];
    }
  }

  loadHistory(chatId: string): Message[] {
    const rows = this.stmtLoadHistory.all(chatId) as MessageRow[];
    return rows.map((r) => {
      const role = r.role as 'user' | 'assistant';
      try {
        return { role, content: JSON.parse(r.content_blocks) as Message['content'] };
      } catch {
        // One corrupted row (crash mid-write, manual DB edit) must not nuke
        // the entire session. Substitute a placeholder so the rest loads;
        // mirrors the defensive parse in getAIAuthorshipForFile.
        return {
          role,
          content: [{ type: 'text', text: '[unreadable message — content could not be parsed]' }]
        } as Message;
      }
    });
  }

  forkChat(
    srcChatId: string,
    throughMessageId: number,
    newTitle?: string
  ): ChatSession {
    const src = this.getChat(srcChatId);
    if (!src) throw new Error(`Source chat ${srcChatId} not found`);

    const rows = this.stmtListMessagesUpTo.all(srcChatId, throughMessageId + 1) as MessageRow[];

    // Pair-safety: a fork must never end on an assistant `tool_use` whose
    // matching `tool_result` lands just past the cut — that orphan makes the
    // branch unsendable (every provider rejects a tool_use with no following
    // tool_result). When the boundary message is such a turn, pull in the
    // trailing tool_result frame(s) that complete it.
    if (rows.length > 0) {
      const last = rows[rows.length - 1]!;
      if (last.role === 'assistant' && blocksHaveToolUse(last.content_blocks)) {
        const after = this.stmtListMessagesAfter.all(srcChatId, last.id) as MessageRow[];
        for (const m of after) {
          if (m.role === 'user' && blocksAreAllToolResult(m.content_blocks)) {
            rows.push(m);
          } else {
            break;
          }
        }
      }
    }

    const newChat = this.createChat(src.workspaceId, newTitle ?? `${src.title} (fork)`);

    const insertMany = this.db.transaction((msgs: MessageRow[]) => {
      for (const m of msgs) {
        const res = this.stmtAppendMessage.run({
          chatId: newChat.id,
          role: m.role,
          contentBlocks: m.content_blocks,
          ts: m.ts
        });
        // Mirror into FTS so forked chats are searchable too. Without this the
        // fork's rows are missing from messages_fts, and the boot backfill
        // would then try to re-insert every message (colliding on rowid).
        try {
          const body = extractTextFromBlocks(m.content_blocks);
          if (body) this.stmtFtsInsert.run(res.lastInsertRowid, newChat.id, m.role, body);
        } catch {
          // FTS hiccup must never break the fork write path.
        }
      }
    });
    insertMany(rows);

    return { ...newChat, messageCount: rows.length };
  }


  truncateAfter(chatId: string, messageId: number): void {
    this.stmtTruncateAfter.run(chatId, messageId);
    this.stmtTouchUpdated.run(Date.now(), chatId);
  }

  /**
   * Drop the Nth authored user message and everything after it — the stored
   * half of a checkpoint rewind, where the transcript must end up matching the
   * restored files instead of describing work that no longer exists.
   *
   * `userTurnIndex` counts AUTHORED user messages only (0-based), the same
   * index the renderer's timeline uses; tool_result frames are stored with
   * role 'user' too and must not be counted. Returns false when that turn
   * isn't in this chat.
   */
  truncateFromUserTurn(chatId: string, userTurnIndex: number): boolean {
    const boundary = this.messageIdBeforeUserTurn(chatId, userTurnIndex);
    if (boundary === null) return false;
    this.truncateAfter(chatId, boundary);
    return true;
  }

  /**
   * Row id of the last message BEFORE the Nth authored user message — the cut
   * line for "everything up to that turn". Returns 0 when that turn is the
   * first message (truncateAfter is exclusive and every real rowid is > 0),
   * null when the chat has no such turn.
   *
   * Counts authored user messages only: tool_result frames are stored with
   * role 'user' and would otherwise shift the index away from the one the
   * timeline (and the checkpoint snapshots) use.
   */
  messageIdBeforeUserTurn(chatId: string, userTurnIndex: number): number | null {
    if (userTurnIndex < 0) return null;
    const rows = this.stmtLoadHistory.all(chatId) as MessageRow[];
    let seen = -1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.role !== 'user' || blocksAreAllToolResult(row.content_blocks)) continue;
      seen++;
      if (seen !== userTurnIndex) continue;
      const prev = rows[i - 1];
      return prev ? prev.id : 0;
    }
    return null;
  }

  /**
   * Walk all messages across all sessions to find tool calls that touched
   * the given file path. Recognises write_to_file, replace_in_file, and
   * compose_changes tool uses. Returns one entry per line mentioned; when
   * line-number information is unavailable the entry is emitted on line 1.
   */
  getAIAuthorshipForFile(filePath: string): AIAuthorshipEntry[] {
    const results: AIAuthorshipEntry[] = [];

    // Load every session that might have touched this file.
    const allSessions = this.db
      .prepare(`SELECT id, model FROM chats`)
      .all() as Array<{ id: string; model: string | null }>;

    for (const session of allSessions) {
      const messages = this.stmtLoadHistory.all(session.id) as MessageRow[];
      let turnIndex = 0;

      for (const msg of messages) {
        if (msg.role !== 'assistant') continue;

        let blocks: unknown;
        try {
          blocks = JSON.parse(msg.content_blocks);
        } catch {
          turnIndex++;
          continue;
        }

        if (!Array.isArray(blocks)) {
          turnIndex++;
          continue;
        }

        for (const block of blocks as unknown[]) {
          if (
            typeof block !== 'object' ||
            block === null ||
            !('type' in block)
          ) continue;

          const b = block as Record<string, unknown>;
          if (b['type'] !== 'tool_use') continue;

          const toolName = b['name'];
          if (
            toolName !== 'write_to_file' &&
            toolName !== 'replace_in_file' &&
            toolName !== 'compose_changes'
          ) continue;

          const input = b['input'] as Record<string, unknown> | undefined;
          if (!input) continue;

          // write_to_file / replace_in_file: { path: string, ... }
          if (toolName === 'write_to_file' || toolName === 'replace_in_file') {
            const toolPath = input['path'];
            if (typeof toolPath !== 'string') continue;
            if (!filePath.endsWith(toolPath) && toolPath !== filePath) continue;

            // replace_in_file may carry line numbers via old_str context —
            // we don't have exact lines, so we emit line 1.
            const line = typeof input['line'] === 'number' ? (input['line'] as number) : 1;
            results.push({
              line,
              sessionId: session.id,
              turnIndex,
              model: session.model ?? 'unknown',
              confidence: undefined
            });
          } else if (toolName === 'compose_changes') {
            // compose_changes: { changes: Array<{ path, content }> }
            const changes = input['changes'];
            if (!Array.isArray(changes)) continue;
            for (const change of changes as unknown[]) {
              if (typeof change !== 'object' || change === null) continue;
              const c = change as Record<string, unknown>;
              const toolPath = c['path'];
              if (typeof toolPath !== 'string') continue;
              if (!filePath.endsWith(toolPath) && toolPath !== filePath) continue;
              results.push({
                line: 1,
                sessionId: session.id,
                turnIndex,
                model: session.model ?? 'unknown',
                confidence: undefined
              });
            }
          }
        }

        turnIndex++;
      }
    }

    // Deduplicate by (line, sessionId, turnIndex) — multiple passes may emit dupes.
    const seen = new Set<string>();
    return results.filter((e) => {
      const key = `${e.line}:${e.sessionId}:${e.turnIndex}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * Return raw content_blocks JSON strings for all assistant messages
   * belonging to the given chat IDs. Used by SpendManager.breakdownByTool
   * to count tool_use blocks without loading full history into memory.
   * chatIds come from our own audit log (UUIDs) — never from user input.
   */
  getAssistantBlocksForChats(chatIds: string[]): Array<{ chatId: string; content_blocks: string }> {
    if (chatIds.length === 0) return [];
    const placeholders = chatIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT chat_id AS chatId, content_blocks FROM messages WHERE role = 'assistant' AND chat_id IN (${placeholders})`
      )
      .all(...chatIds) as Array<{ chatId: string; content_blocks: string }>;
    return rows;
  }
}
