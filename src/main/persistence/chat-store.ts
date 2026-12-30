import Database from 'better-sqlite3';
import * as crypto from 'node:crypto';
import { canonicalRoot } from '../workspace/canonical-root';
import type { Message } from '../providers/types';
import type { AIWrite } from '@shared/types';
import { extractTextFromBlocks } from './db';

// The shared definitions, not second copies of them. Each of these agreed
// with `shared/types.ts` field for field — which is the state a duplicate is
// in right up until someone edits one side of it.
export type { ChatSession } from '@shared/types';
import type { ChatSession } from '@shared/types';

/**
 * Strip FTS5 operator characters (`"`, `*`, `(`, `)`, `-`, `+`, `^`) and
 * control bytes so users can't accidentally trigger advanced queries
 * (or break the prepared statement with an unclosed quote). The result
 * runs straight through `messages_fts MATCH ?` as a phrase prefix.
 */
/**
 * The user's text, as literal terms rather than as a query language.
 *
 * It used to strip seven characters — control codes and `"*()+^-` — and pass
 * the rest to FTS5 as a MATCH expression. Everything it missed was still
 * SYNTAX. Measured against a real table holding every string searched for,
 * NINE of sixteen ordinary searches came back empty:
 *
 *   TODO:   note: remember   error: ENOENT   http://localhost:5173
 *   C:\Users\oguz   12:30   NOT found   a}b   it's fine
 *
 * Three causes. A colon is FTS5's COLUMN filter, so `error: ENOENT` asks for
 * a column called `error` and the statement throws — into the catch that
 * returns `[]`, which is why it reads as "no results" rather than as a
 * failure. A single quote OPENS a string literal, so `it's fine` never
 * closes one. A leading `NOT`, or a stray brace, is a syntax error the same
 * way. A user searching their own transcripts for a URL, a Windows path or a
 * time of day was told, silently, that they had never written it.
 *
 * So no syntax is passed at all: each whitespace-separated token becomes a
 * double-quoted FTS5 phrase with any embedded quote doubled, and the phrases
 * are joined by spaces, which FTS5 reads as an implicit AND. Tokenisation
 * still happens INSIDE a phrase, so `a quoted error: term` matches the word `error`.
 *
 * `cats OR dogs` is three words now. Nothing documented that boolean, and
 * the old sanitiser had already taken phrase search, prefix search and
 * negation away; keeping one operator by accident is not a feature.
 */
function sanitiseFtsQuery(query: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = query.replace(/[\x00-\x1f]/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned
    .split(/\s+/)
    .map((token) => '"' + token.replace(/"/g, '""') + '"')
    .join(' ');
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

/**
 * The tools that have ever written a file, current and retired.
 *
 * Archived transcripts replay through this the way the renderer's tool-name
 * sets do: `write_file` is from the 118-tool era and appears in real history,
 * while `compose_changes` appears in none of it and is kept for the same
 * reason — a transcript that has one is still a transcript.
 */
const WRITE_TOOL_NAMES = new Set([
  'write_to_file',
  'replace_in_file',
  'compose_changes',
  'write_file'
]);

/** Forward slashes, no `./`, no trailing slash, case-folded on Windows. */
function normalizeRecordedPath(raw: string): string {
  const flat = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  return process.platform === 'win32' ? flat.toLowerCase() : flat;
}

/**
 * Whether two paths name the same file.
 *
 * A recorded path is workspace-relative; a query may be absolute when it came
 * from a peek. The suffix is therefore allowed, but ANCHORED on a separator —
 * `a.ts` does not answer for `src/a.ts`, which the old unanchored `endsWith`
 * could not tell apart.
 */
function samePath(recorded: string, wanted: string): boolean {
  if (recorded === wanted) return true;
  // Only an ABSOLUTE path may be matched by its tail. Allowing it in both
  // directions let a write to `a.ts` answer a query for `src/a.ts`, which is
  // the same false positive the unanchored `endsWith` made, one separator in.
  if (isAbsolutePath(wanted)) return wanted.endsWith('/' + recorded);
  if (isAbsolutePath(recorded)) return recorded.endsWith('/' + wanted);
  return false;
}

function isAbsolutePath(p: string): boolean {
  return p.startsWith('/') || /^[a-z]:\//i.test(p);
}

/** Whether one write call touched the wanted path, counted once per call. */
function callTouches(input: unknown, wanted: string): boolean {
  if (typeof input !== 'object' || input === null) return false;
  const i = input as Record<string, unknown>;
  const direct = i['path'];
  if (typeof direct === 'string' && samePath(normalizeRecordedPath(direct), wanted)) return true;
  // compose_changes: { changes: Array<{ path }> }
  const changes = i['changes'];
  if (!Array.isArray(changes)) return false;
  return changes.some((c) => {
    if (typeof c !== 'object' || c === null) return false;
    const p = (c as Record<string, unknown>)['path'];
    return typeof p === 'string' && samePath(normalizeRecordedPath(p), wanted);
  });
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

/**
 * Every `tool_use` id in a stored `content_blocks` array.
 *
 * The side tables — `ui_meta` and `tool_outcomes` — are keyed by
 * (chat_id, tool_use_id), and a fork copies the blocks verbatim, so the ids
 * it needs to carry are the ones written inside the rows it kept.
 */
function toolUseIdsIn(contentBlocks: string): string[] {
  try {
    const blocks: unknown = JSON.parse(contentBlocks);
    if (!Array.isArray(blocks)) return [];
    return blocks
      .filter((b) => (b as { type?: string })?.type === 'tool_use')
      .map((b) => String((b as { id?: unknown }).id ?? ''))
      .filter((id) => id.length > 0);
  } catch {
    return [];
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
export function workspaceIdFromPath(
  absolutePath: string,
  isWindows = process.platform === 'win32'
): string {
  // Canonicalised HERE as well as at `WorkspaceService.setRoot`, and that is
  // not the duplication this guide warns about: `setRoot` decides what the
  // SESSION's root is, while this is the identity function, and it is called
  // with paths that never went through the service — `background/manager.ts`
  // on a worktree, a row restored from disk. An id function that answers two
  // things for one folder is the bug; making it total costs one call.
  return crypto
    .createHash('sha1')
    .update(canonicalRoot(absolutePath, isWindows))
    .digest('hex')
    .slice(0, 12);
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
  private readonly stmtUiMetaCopy: Database.Statement;
  private readonly stmtToolOutcomeUpsert: Database.Statement;
  private readonly stmtToolOutcomeDelete: Database.Statement;
  private readonly stmtToolOutcomeCopy: Database.Statement;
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
    this.stmtUiMetaCopy = db.prepare(`
      INSERT OR REPLACE INTO ui_meta (chat_id, scope, key, payload)
      SELECT ?, scope, key, payload FROM ui_meta WHERE chat_id = ? AND key = ?
    `);
    this.stmtToolOutcomeUpsert = db.prepare(`
      INSERT OR REPLACE INTO tool_outcomes (chat_id, tool_use_id, kind)
      VALUES (?, ?, ?)
    `);
    this.stmtToolOutcomeDelete = db.prepare(`DELETE FROM tool_outcomes WHERE chat_id = ?`);
    this.stmtToolOutcomeCopy = db.prepare(`
      INSERT OR REPLACE INTO tool_outcomes (chat_id, tool_use_id, kind)
      SELECT ?, tool_use_id, kind FROM tool_outcomes
      WHERE chat_id = ? AND tool_use_id = ?
    `);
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
      this.stmtToolOutcomeDelete.run(id);
    } catch {
      // Never let replay-metadata cleanup break chat deletion.
    }
  }

  /**
   * Record WHOSE error a tool call answered with, keyed by its `tool_use_id`.
   *
   * The transcript cannot say. A persisted `tool_result` carries `type`,
   * `tool_use_id`, `content` and `is_error` and nothing else, so reading the
   * archive back could only ever count errors, not failures — and of the
   * thirty-six in this machine's archive at least eleven were the harness
   * working: five writes refused because their skill was never loaded, six
   * `design_contrast` exits reporting the count its own description calls
   * the finding. Only errored calls get a row; a successful one has no kind
   * to record and nothing asks.
   */
  saveToolOutcome(chatId: string, toolUseId: string, kind: string): void {
    try {
      this.stmtToolOutcomeUpsert.run(chatId, toolUseId, kind);
    } catch {
      // Best-effort, the same promise `saveUiMeta` makes: analysis metadata
      // must never break the agent loop.
    }
  }

  /**
   * Persist a renderer-only replay payload — a tool's rich display, keyed by
   * its `tool_use_id`. INSERT OR REPLACE, so a later write for the same call
   * wins, matching the live reducer.
   *
   * One scope, because one is all anything writes or reads. (This comment
   * also promised "proof chips", which were the `turn` scope below.)
   *
   * The union used to allow `'turn'` as well, for a `VerifyResult[]` keyed by
   * assistant-row ordinal. Nothing in main ever wrote one — this method has
   * exactly one caller — and the single reader in `ipc/chat.ts` handles
   * `scope === 'tool'` and nothing else, so a `turn` row written tomorrow
   * would be loaded and dropped on the floor. The guide also described a
   * `plan` scope that was never even in this union. Narrowed 2026-09-20 so
   * the type refuses what the reader would ignore.
   */
  saveUiMeta(chatId: string, scope: 'tool', key: string, payload: unknown): void {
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
    // The guard measures what the USER typed, not the quoted expression built
    // from it: every token gains two quotes, so a one-character search came
    // out three characters long and sailed past a length check meant for it.
    const typed = query.replace(/\s+/g, ' ').trim();
    if (typed.length < 2) return [];
    const sanitised = sanitiseFtsQuery(query);
    if (!sanitised) return [];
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

        // The side tables are keyed by (chat_id, tool_use_id), and the
        // blocks were copied verbatim, so the fork carries the same ids
        // under a new chat. Without this a forked design conversation
        // replayed with every screenshot gone from its tool cards, and its
        // errored calls read as `kind not recorded`. Only the ids in the
        // rows the fork KEPT: a fork is a prefix, and a display for a call
        // past the cut is a row nothing can reference.
        for (const toolUseId of toolUseIdsIn(m.content_blocks)) {
          try {
            this.stmtUiMetaCopy.run(newChat.id, srcChatId, toolUseId);
            this.stmtToolOutcomeCopy.run(newChat.id, srcChatId, toolUseId);
          } catch {
            // Same promise as the FTS mirror above: replay metadata must
            // never break the fork write path.
          }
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
   * Which conversations wrote this file, newest first.
   *
   * Three things were wrong with the version this replaces. It matched with
   * `filePath.endsWith(toolPath)`, so a query for `src/a.ts` was answered by a
   * write to any `a.ts` — and, on Windows, an absolute query never matched a
   * recorded relative path at all, because one side has backslashes. It
   * searched EVERY workspace, so another project's `src/app/page.tsx` counted
   * as this one's. And it emitted a `line: 1` for every hit, which is not a
   * line number, it is the absence of one.
   *
   * `relPath` is workspace-relative and forward-slashed; the caller owns that
   * conversion because it is the side that knows the root.
   */
  getFileWrites(workspaceId: string, relPath: string): AIWrite[] {
    const wanted = normalizeRecordedPath(relPath);
    if (!wanted) return [];

    const rows = this.db
      .prepare(
        `SELECT m.id AS id, m.chat_id AS chatId, m.content_blocks AS blocks, m.ts AS ts,
                c.title AS title, c.model AS model
           FROM messages m
           JOIN chats c ON c.id = m.chat_id
          WHERE m.role = 'assistant' AND c.workspace_id = ?
          ORDER BY m.ts DESC, m.id DESC`
      )
      .all(workspaceId) as Array<{
      id: number;
      chatId: string;
      blocks: string;
      ts: number;
      title: string;
      model: string | null;
    }>;

    const writes: AIWrite[] = [];
    for (const row of rows) {
      let blocks: unknown;
      try {
        blocks = JSON.parse(row.blocks);
      } catch {
        continue;
      }
      if (!Array.isArray(blocks)) continue;

      for (const block of blocks as unknown[]) {
        if (typeof block !== 'object' || block === null) continue;
        const b = block as Record<string, unknown>;
        if (b['type'] !== 'tool_use') continue;
        const tool = b['name'];
        if (typeof tool !== 'string' || !WRITE_TOOL_NAMES.has(tool)) continue;
        // One call is one write even when it names the path twice.
        if (!callTouches(b['input'], wanted)) continue;
        writes.push({
          chatId: row.chatId,
          chatTitle: row.title,
          tool,
          ts: row.ts,
          model: row.model
        });
      }
    }
    return writes;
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
