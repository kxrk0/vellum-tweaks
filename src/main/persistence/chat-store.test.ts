import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { ChatPersistence, workspaceIdFromPath } from './chat-store';
import { migrate } from './db';

import { openMemoryDb, describeIfSqlite } from './test-sqlite';

function makeStore(): { db: Database.Database; store: ChatPersistence } {
  const db = openMemoryDb();
  db.pragma('foreign_keys = ON');
  migrate(db);
  return { db, store: new ChatPersistence(db) };
}

describeIfSqlite('ChatPersistence', () => {
  let store: ChatPersistence;
  let db: Database.Database;

  beforeEach(() => {
    ({ db, store } = makeStore());
  });

  describe('createChat', () => {
    it('returns a session with a generated id, default title, archived=false', () => {
      const session = store.createChat('ws-1');
      expect(session.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(session.workspaceId).toBe('ws-1');
      expect(session.title).toBe('New chat');
      expect(session.archived).toBe(false);
      expect(session.messageCount).toBe(0);
      expect(session.created).toBe(session.updated);
    });

    it('persists the session so getChat can retrieve it', () => {
      const created = store.createChat('ws-1', 'Custom title');
      const fetched = store.getChat(created.id);
      expect(fetched).not.toBeNull();
      expect(fetched!.id).toBe(created.id);
      expect(fetched!.title).toBe('Custom title');
    });
  });

  describe('appendMessage + loadHistory', () => {
    it('round-trips ContentBlock arrays through JSON serialization', () => {
      const chat = store.createChat('ws-1');
      const blocks = [
        { type: 'text' as const, text: 'merhaba' },
        { type: 'thinking' as const, text: 'düşünüyorum', signature: 'sig-xyz' },
      ];
      store.appendMessage(chat.id, 'assistant', blocks);
      const history = store.loadHistory(chat.id);
      expect(history).toHaveLength(1);
      expect(history[0]!.role).toBe('assistant');
      expect(history[0]!.content).toEqual(blocks);
    });

    it('preserves insertion order even when ts values collide', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'one' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'two' }]);
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'three' }]);

      const history = store.loadHistory(chat.id);
      expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
      expect(history.map((m) => (m.content as Array<{ text: string }>)[0]!.text)).toEqual([
        'one',
        'two',
        'three',
      ]);
    });

    it('bumps the chat updated timestamp on every append', async () => {
      const chat = store.createChat('ws-1');
      const initialUpdated = chat.updated;
      await new Promise((r) => setTimeout(r, 5));
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'hi' }]);
      const fetched = store.getChat(chat.id);
      expect(fetched!.updated).toBeGreaterThan(initialUpdated);
    });

    it('tolerates a corrupted content_blocks row without losing the whole session', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'good before' }]);
      // Inject a row with invalid JSON directly (simulates a crash mid-write).
      db.prepare(
        'INSERT INTO messages (chat_id, role, content_blocks, ts) VALUES (?, ?, ?, ?)'
      ).run(chat.id, 'assistant', '{not valid json', Date.now());
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'good after' }]);

      const history = store.loadHistory(chat.id);
      expect(history).toHaveLength(3);
      // Corrupted row becomes a placeholder, role preserved.
      expect(history[1]!.role).toBe('assistant');
      expect((history[1]!.content as Array<{ type: string; text: string }>)[0]!.text).toMatch(/unreadable/i);
      // Surrounding good rows still load intact.
      expect((history[0]!.content as Array<{ text: string }>)[0]!.text).toBe('good before');
      expect((history[2]!.content as Array<{ text: string }>)[0]!.text).toBe('good after');
    });

    it('isolates messages per chat', () => {
      const a = store.createChat('ws-1');
      const b = store.createChat('ws-1');
      store.appendMessage(a.id, 'user', [{ type: 'text', text: 'A' }]);
      store.appendMessage(b.id, 'user', [{ type: 'text', text: 'B' }]);

      expect(store.loadHistory(a.id)).toHaveLength(1);
      expect(store.loadHistory(b.id)).toHaveLength(1);
      expect((store.loadHistory(a.id)[0]!.content as Array<{ text: string }>)[0]!.text).toBe('A');
    });
  });

  describe('listChats', () => {
    it('returns only chats for the requested workspace, ordered by updated DESC', async () => {
      const a = store.createChat('ws-1', 'first');
      await new Promise((r) => setTimeout(r, 2));
      const b = store.createChat('ws-1', 'second');
      store.createChat('ws-2', 'other-workspace');

      const list = store.listChats('ws-1');
      expect(list).toHaveLength(2);
      expect(list[0]!.id).toBe(b.id);
      expect(list[1]!.id).toBe(a.id);
    });

    it('reports messageCount from JOIN aggregate', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'q' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'a' }]);

      const [row] = store.listChats('ws-1');
      expect(row!.messageCount).toBe(2);
    });

    it('respects the limit parameter', () => {
      for (let i = 0; i < 5; i++) store.createChat('ws-1', `c${i}`);
      expect(store.listChats('ws-1', 3)).toHaveLength(3);
    });
  });

  describe('setArchived / archived flag', () => {
    it('flips the archived flag and survives a reload', () => {
      const chat = store.createChat('ws-1');
      store.setArchived(chat.id, true);
      expect(store.getChat(chat.id)!.archived).toBe(true);
      store.setArchived(chat.id, false);
      expect(store.getChat(chat.id)!.archived).toBe(false);
    });
  });

  describe('deleteChat', () => {
    it('cascades to messages (FK ON DELETE CASCADE)', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'hi' }]);
      store.deleteChat(chat.id);

      expect(store.getChat(chat.id)).toBeNull();
      const orphans = db
        .prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?')
        .get(chat.id) as { n: number };
      expect(orphans.n).toBe(0);
    });
  });

  describe('truncateAfter', () => {
    it('deletes only messages strictly after the given id', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: '1' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: '2' }]);
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: '3' }]);

      const rows = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id')
        .all(chat.id) as Array<{ id: number }>;
      const keepUpToId = rows[1]!.id;

      store.truncateAfter(chat.id, keepUpToId);

      const remaining = store.loadHistory(chat.id);
      expect(remaining).toHaveLength(2);
      expect((remaining[1]!.content as Array<{ text: string }>)[0]!.text).toBe('2');
    });
  });

  describe('messageIdBeforeUserTurn', () => {
    it('returns the row before the addressed user turn', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'first' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'answer' }]);
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'second' }]);
      const rows = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id')
        .all(chat.id) as Array<{ id: number }>;
      expect(store.messageIdBeforeUserTurn(chat.id, 1)).toBe(rows[1]!.id);
    });

    it('returns 0 for the first turn — nothing precedes it', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'first' }]);
      expect(store.messageIdBeforeUserTurn(chat.id, 0)).toBe(0);
    });

    it('returns null for a turn the chat does not have', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'only' }]);
      expect(store.messageIdBeforeUserTurn(chat.id, 5)).toBeNull();
      expect(store.messageIdBeforeUserTurn(chat.id, -1)).toBeNull();
    });
  });

  describe('truncateFromUserTurn', () => {
    it('drops the addressed user turn and everything after it', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'first' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'answer 1' }]);
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'second' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'answer 2' }]);

      expect(store.truncateFromUserTurn(chat.id, 1)).toBe(true);
      const remaining = store.loadHistory(chat.id);
      expect(remaining).toHaveLength(2);
      expect((remaining[0]!.content as Array<{ text: string }>)[0]!.text).toBe('first');
    });

    it('does not count tool_result frames as user turns', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'first' }]);
      store.appendMessage(chat.id, 'assistant', [
        { type: 'tool_use', id: 't1', name: 'read_file', input: {} },
      ]);
      store.appendMessage(chat.id, 'user', [
        { type: 'tool_result', tool_use_id: 't1', content: 'ok' },
      ]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'done' }]);
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'second' }]);

      expect(store.truncateFromUserTurn(chat.id, 1)).toBe(true);
      // Everything up to and including 'done' survives; only 'second' goes.
      expect(store.loadHistory(chat.id)).toHaveLength(4);
    });

    it('clears the chat when the first user turn is the target', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'first' }]);
      store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'answer' }]);

      expect(store.truncateFromUserTurn(chat.id, 0)).toBe(true);
      expect(store.loadHistory(chat.id)).toHaveLength(0);
    });

    it('reports false for a turn index the chat does not have', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'only' }]);
      expect(store.truncateFromUserTurn(chat.id, 3)).toBe(false);
      expect(store.truncateFromUserTurn(chat.id, -1)).toBe(false);
      expect(store.loadHistory(chat.id)).toHaveLength(1);
    });
  });

  /**
   * A fork copies the messages and left the evidence behind.
   *
   * `ui_meta` is the renderer-only replay payload keyed by `tool_use_id` —
   * screenshots, diagnostics rows, search hits — and `GetHistory` joins it
   * back so a reloaded transcript renders like a live one. `tool_outcomes`
   * is the other side table on the same key: whose error a call answered
   * with, which is what the archive miner reads.
   *
   * `forkChat` copies each message’s `content_blocks` VERBATIM, so the fork
   * carries the same `tool_use_id`s — and it mirrors the FTS rows, because
   * somebody noticed that one. It copied neither side table. So a forked
   * design conversation replayed with every screenshot gone from its tool
   * cards, and the branch’s errored calls read as `kind not recorded`.
   *
   * Only the ids the fork actually kept: a fork is a PREFIX, and copying
   * displays for calls past the cut would put rows in the table that nothing
   * can ever reference.
   */
  describe('forkChat carries the side tables', () => {
    const withTool = (id: string) => [
      { type: 'tool_use', id, name: 'take_screenshot', input: {} },
    ];
    const msgIds = (chatId: string): number[] =>
      (
        db.prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id').all(chatId) as Array<{
          id: number;
        }>
      ).map((r) => r.id);
    const outcomes = (chatId: string) =>
      db
        .prepare('SELECT tool_use_id, kind FROM tool_outcomes WHERE chat_id = ?')
        .all(chatId) as Array<{ tool_use_id: string; kind: string }>;

    it('copies the tool displays for the messages it kept', () => {
      const src = store.createChat('ws-1');
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'shot it' }]);
      store.appendMessage(src.id, 'assistant', withTool('call-1'));
      store.saveUiMeta(src.id, 'tool', 'call-1', { kind: 'image', path: 'a.png' });

      const ids = msgIds(src.id);
      const forked = store.forkChat(src.id, ids[ids.length - 1]!, 'branch');

      const meta = store.loadUiMeta(forked.id);
      expect(meta, 'the fork replays with every screenshot gone').toHaveLength(1);
      expect(meta[0]!.key).toBe('call-1');
      expect(meta[0]!.payload).toEqual({ kind: 'image', path: 'a.png' });
    });

    it('copies the outcome kinds too', () => {
      const src = store.createChat('ws-1');
      store.appendMessage(src.id, 'assistant', withTool('call-1'));
      store.saveToolOutcome(src.id, 'call-1', 'refusal');

      const ids = msgIds(src.id);
      const forked = store.forkChat(src.id, ids[ids.length - 1]!, 'branch');

      expect(outcomes(forked.id)).toEqual([{ tool_use_id: 'call-1', kind: 'refusal' }]);
    });

    it('leaves the source untouched', () => {
      const src = store.createChat('ws-1');
      store.appendMessage(src.id, 'assistant', withTool('call-1'));
      store.saveUiMeta(src.id, 'tool', 'call-1', { kind: 'image', path: 'a.png' });

      const ids = msgIds(src.id);
      store.forkChat(src.id, ids[ids.length - 1]!, 'branch');

      expect(store.loadUiMeta(src.id)).toHaveLength(1);
    });

    it('does not carry a display for a call past the cut', () => {
      // A fork is a prefix. A row nothing in the branch can reference is
      // table growth, not evidence.
      const src = store.createChat('ws-1');
      store.appendMessage(src.id, 'assistant', withTool('call-1'));
      store.appendMessage(src.id, 'assistant', withTool('call-2'));
      store.saveUiMeta(src.id, 'tool', 'call-1', { kind: 'image', path: 'a.png' });
      store.saveUiMeta(src.id, 'tool', 'call-2', { kind: 'image', path: 'b.png' });

      const forked = store.forkChat(src.id, msgIds(src.id)[0]!, 'branch');

      expect(store.loadUiMeta(forked.id).map((m) => m.key)).toEqual(['call-1']);
    });

    it('a fork with no tool calls carries nothing and does not throw', () => {
      const src = store.createChat('ws-1');
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'hi' }]);
      const forked = store.forkChat(src.id, msgIds(src.id)[0]!, 'branch');
      expect(store.loadUiMeta(forked.id)).toEqual([]);
    });
  });

  describe('forkChat', () => {
    it('copies messages up to and including the given id into a new session', () => {
      const src = store.createChat('ws-1', 'original');
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'q1' }]);
      store.appendMessage(src.id, 'assistant', [{ type: 'text', text: 'a1' }]);
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'q2' }]);

      const rows = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id')
        .all(src.id) as Array<{ id: number }>;
      const cutId = rows[1]!.id;

      const forked = store.forkChat(src.id, cutId, 'branch');
      expect(forked.title).toBe('branch');
      expect(forked.workspaceId).toBe('ws-1');
      expect(forked.id).not.toBe(src.id);

      const forkHistory = store.loadHistory(forked.id);
      expect(forkHistory).toHaveLength(2);
      expect((forkHistory[1]!.content as Array<{ text: string }>)[0]!.text).toBe('a1');

      // Source chat is untouched.
      expect(store.loadHistory(src.id)).toHaveLength(3);
    });

    it('throws when the source chat does not exist', () => {
      expect(() => store.forkChat('nonexistent', 1)).toThrow(/not found/);
    });

    it('mirrors forked messages into FTS so the fork is searchable', () => {
      const src = store.createChat('ws-1', 'orig');
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'unique forktoken inside' }]);
      const rows = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id')
        .all(src.id) as Array<{ id: number }>;

      const forked = store.forkChat(src.id, rows[0]!.id, 'branch');

      const ids = store.searchChats('forktoken').map((r) => r.chatId);
      expect(ids).toContain(src.id);
      expect(ids).toContain(forked.id);
    });

    it('pulls in the trailing tool_result when the cut lands on an assistant tool_use', () => {
      // q1 → assistant(tool_use) → user(tool_result) → q2. Cutting AT the
      // assistant tool_use must not orphan it — the matching tool_result has to
      // come along or the forked branch is unsendable (provider 400).
      const src = store.createChat('ws-1', 'orig');
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'q1' }]);
      store.appendMessage(src.id, 'assistant', [
        { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a.ts' } },
      ]);
      store.appendMessage(src.id, 'user', [
        { type: 'tool_result', tool_use_id: 't1', content: 'file body' },
      ]);
      store.appendMessage(src.id, 'user', [{ type: 'text', text: 'q2' }]);

      const rows = db
        .prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id')
        .all(src.id) as Array<{ id: number }>;
      const toolUseId = rows[1]!.id;

      const forked = store.forkChat(src.id, toolUseId, 'branch');
      const forkHistory = store.loadHistory(forked.id);

      // [q1, assistant(tool_use), user(tool_result)] — the tool_result was
      // pulled in past the cut; q2 (a fresh user turn) was NOT.
      expect(forkHistory).toHaveLength(3);
      const lastBlocks = forkHistory[2]!.content as Array<{ type: string }>;
      expect(lastBlocks[0]!.type).toBe('tool_result');
    });
  });


  describe('getFileWrites', () => {
    const write = (path: string, tool = 'write_to_file'): Record<string, unknown> => ({
      type: 'tool_use',
      id: `t_${Math.random().toString(36).slice(2)}`,
      name: tool,
      input: { path, content: '...' },
    });

    it('answers with the conversation that wrote the file, newest first', () => {
      const older = store.createChat('ws-1', 'the first pass');
      store.updateChat(older.id, { model: 'claude-sonnet-4-6' });
      store.appendMessage(older.id, 'assistant', [write('src/foo.ts')] as never);
      const newer = store.createChat('ws-1', 'the fix');
      store.appendMessage(newer.id, 'assistant', [write('src/foo.ts', 'replace_in_file')] as never);

      const writes = store.getFileWrites('ws-1', 'src/foo.ts');
      expect(writes.map((w) => w.chatTitle)).toEqual(['the fix', 'the first pass']);
      expect(writes[0]!.tool).toBe('replace_in_file');
      expect(writes[1]!.model).toBe('claude-sonnet-4-6');
      // A real timestamp, not a turn ordinal standing in for one.
      expect(writes[0]!.ts).toBeGreaterThan(0);
    });

    it('does not answer for another workspace', () => {
      const mine = store.createChat('ws-1');
      store.appendMessage(mine.id, 'assistant', [write('src/app/page.tsx')] as never);
      const theirs = store.createChat('ws-2');
      store.appendMessage(theirs.id, 'assistant', [write('src/app/page.tsx')] as never);

      expect(store.getFileWrites('ws-1', 'src/app/page.tsx')).toHaveLength(1);
      expect(store.getFileWrites('ws-1', 'src/app/page.tsx')[0]!.chatId).toBe(mine.id);
    });

    it('anchors the suffix on a separator', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'assistant', [write('a.ts')] as never);
      // `'src/a.ts'.endsWith('a.ts')` is true and these are different files.
      expect(store.getFileWrites('ws-1', 'src/a.ts')).toHaveLength(0);
      expect(store.getFileWrites('ws-1', 'a.ts')).toHaveLength(1);
    });

    it('matches an absolute query against a recorded relative path', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'assistant', [write('src/foo.ts')] as never);
      // What a peek passes on Windows. Backslashes used to make this empty.
      expect(store.getFileWrites('ws-1', 'C:/repo/src/foo.ts')).toHaveLength(1);
    });

    it('counts one call once however many times it names the path', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'assistant', [
        {
          type: 'tool_use',
          id: 't1',
          name: 'compose_changes',
          input: { changes: [{ path: 'src/x.ts' }, { path: 'src/x.ts' }] },
        },
      ] as never);
      expect(store.getFileWrites('ws-1', 'src/x.ts')).toHaveLength(1);
    });

    it('reads the retired write tool names archived transcripts carry', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'assistant', [write('legacy.ts', 'write_file')] as never);
      expect(store.getFileWrites('ws-1', 'legacy.ts')).toHaveLength(1);
    });

    it('is empty for a file no conversation wrote', () => {
      const chat = store.createChat('ws-1');
      store.appendMessage(chat.id, 'assistant', [write('src/foo.ts')] as never);
      expect(store.getFileWrites('ws-1', 'src/bar.ts')).toEqual([]);
    });
  });

});

describeIfSqlite('searchChats (FTS5)', () => {
  let store: ChatPersistence;

  beforeEach(() => {
    ({ store } = makeStore());
  });

  it('returns a matching chat when message body contains the query', () => {
    const chat = store.createChat('ws-1', 'Auth refactor');
    store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'we have an auth bug in middleware' }]);
    store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'I see the issue in auth.ts' }]);

    const results = store.searchChats('auth bug');
    expect(results).toHaveLength(1);
    expect(results[0]!.chatId).toBe(chat.id);
    expect(results[0]!.snippet).toBeTruthy();
  });

  it('returns empty array for queries shorter than 2 chars after sanitisation', () => {
    const chat = store.createChat('ws-1');
    store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'hello world' }]);

    expect(store.searchChats('')).toHaveLength(0);
    expect(store.searchChats('x')).toHaveLength(0);
    // Special chars only — stripped to empty string
    expect(store.searchChats('"*')).toHaveLength(0);
  });

  it('does not surface results from tool_use blocks (only text blocks are indexed)', () => {
    const chat = store.createChat('ws-1');
    store.appendMessage(chat.id, 'assistant', [
      { type: 'text', text: 'let me check that' },
      {
        type: 'tool_use',
        id: 'tu1',
        name: 'read_file',
        input: { path: 'secretquery.ts', content: 'uniquetoken12345' }
      },
    ]);

    // The unique token only exists in tool_use input, never in a text block.
    const results = store.searchChats('uniquetoken12345');
    expect(results).toHaveLength(0);
  });

  it('returns distinct chat_ids when multiple messages in one chat match', () => {
    const chat = store.createChat('ws-1');
    store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'auth problem first message' }]);
    store.appendMessage(chat.id, 'user', [{ type: 'text', text: 'auth problem second message' }]);

    const results = store.searchChats('auth problem');
    // Should deduplicate — only one result per chat
    expect(results).toHaveLength(1);
    expect(results[0]!.chatId).toBe(chat.id);
  });
});

describeIfSqlite('workspaceIdFromPath', () => {
  it('produces a stable 12-char hex slug', () => {
    const a = workspaceIdFromPath('C:/Users/me/proj');
    const b = workspaceIdFromPath('C:/Users/me/proj');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
  });

  it('produces different slugs for different paths', () => {
    expect(workspaceIdFromPath('/a')).not.toBe(workspaceIdFromPath('/b'));
  });
});

describeIfSqlite('ui_meta (replay metadata) and tool_outcomes', () => {
  let store: ChatPersistence;
  // The outcome rows have no loader on the store — nothing in the app reads
  // them, the archive miner does — so the assertions query the table.
  let db: Database.Database;

  beforeEach(() => {
    ({ db, store } = makeStore());
  });

  // These two used to write a `'turn'` scope holding a VerifyResult[], which
  // nothing in main has ever written and the single reader has never handled.
  // `npm run typecheck` EXCLUDES test files, so narrowing the union to
  // `'tool'` did not tell them — the only thing that would have is a test
  // that ran, which is what these are now.
  it('round-trips a tool display by its tool_use_id', () => {
    const chat = store.createChat('ws-1');
    const display = { kind: 'image', mediaType: 'image/png', base64: 'aGk=', caption: 'shot' };
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', display);

    const rows = store.loadUiMeta(chat.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.scope).toBe('tool');
    expect(rows[0]!.payload).toEqual(display);
  });

  it('replaces on the same key — a later write for one call wins', () => {
    const chat = store.createChat('ws-1');
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', { kind: 'image', caption: 'first' });
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', { kind: 'image', caption: 'second' });
    const rows = store.loadUiMeta(chat.id);
    expect(rows).toHaveLength(1);
    expect((rows[0]!.payload as { caption: string }).caption).toBe('second');
  });

  it('deleteChat sweeps its ui_meta rows', () => {
    const chat = store.createChat('ws-1');
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', { kind: 'image' });
    store.deleteChat(chat.id);
    expect(store.loadUiMeta(chat.id)).toHaveLength(0);
  });

  /**
   * Whose error a call answered with.
   *
   * The transcript cannot say — a persisted `tool_result` carries `type`,
   * `tool_use_id`, `content` and `is_error` and nothing else, and measured on
   * this machine's archive, every one of thirty-six failures had no kind. So
   * the miner reported `8% failed` when at least eleven were the harness
   * working: five writes refused for an unloaded skill, six `design_contrast`
   * exits reporting the count its own description calls the finding.
   */
  it('records the kind of error a call answered with', () => {
    const chat = store.createChat('ws-1');
    store.saveToolOutcome(chat.id, 'toolu_1', 'refusal');
    store.saveToolOutcome(chat.id, 'toolu_2', 'exit');

    const rows = db
      .prepare('SELECT tool_use_id, kind FROM tool_outcomes WHERE chat_id = ? ORDER BY tool_use_id')
      .all(chat.id) as Array<{ tool_use_id: string; kind: string }>;
    expect(rows).toEqual([
      { tool_use_id: 'toolu_1', kind: 'refusal' },
      { tool_use_id: 'toolu_2', kind: 'exit' },
    ]);
  });

  it('keeps one row per call, so a re-run of the same id corrects it', () => {
    const chat = store.createChat('ws-1');
    store.saveToolOutcome(chat.id, 'toolu_1', 'fault');
    store.saveToolOutcome(chat.id, 'toolu_1', 'exit');
    const rows = db
      .prepare('SELECT kind FROM tool_outcomes WHERE chat_id = ?')
      .all(chat.id) as Array<{ kind: string }>;
    expect(rows).toEqual([{ kind: 'exit' }]);
  });

  it('deleteChat sweeps its tool_outcomes rows too', () => {
    // No FK, the same reason ui_meta has none: it must survive schema drift
    // on an old database. So the sweep is explicit, and untested it is the
    // kind of thing that quietly leaves rows behind for every deleted chat.
    const chat = store.createChat('ws-1');
    store.saveToolOutcome(chat.id, 'toolu_1', 'fault');
    store.deleteChat(chat.id);
    const rows = db.prepare('SELECT * FROM tool_outcomes WHERE chat_id = ?').all(chat.id);
    expect(rows).toHaveLength(0);
  });

  it('countAssistantRows counts only assistant messages', () => {
    const chat = store.createChat('ws-1');
    store.appendMessage(chat.id, 'user', 'hi');
    store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'hello' }]);
    store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'again' }]);
    expect(store.countAssistantRows(chat.id)).toBe(2);
  });
});

/**
 * Nine of sixteen ordinary searches found nothing that was there.
 *
 * `searchChats` hands the user’s text to FTS5 as a MATCH expression after
 * stripping seven characters — control codes and `" * ( ) + ^ -`. Everything
 * else goes through as query SYNTAX, and a search box is not a query
 * language. Measured against a real FTS5 table holding every one of these
 * strings:
 *
 *   found   pagination           *EMPTY  TODO:
 *   found   cats OR dogs         *EMPTY  note: remember
 *   found   NEAR thing           *EMPTY  error: ENOENT
 *   found   foo bar              *EMPTY  http://localhost:5173
 *   found   ekran görüntüsü      *EMPTY  C:\Users\oguz
 *                                *EMPTY  12:30
 *                                *EMPTY  NOT found
 *                                *EMPTY  a}b
 *                                *EMPTY  it’s fine
 *
 * Three causes. A colon is FTS5’s COLUMN filter, so `error: ENOENT` asks for
 * a column named `error` and the statement throws — into the catch that
 * returns `[]`, which is why it reads as "no results" rather than as an
 * error. A single quote OPENS a string literal, so `it's fine` never closes
 * one. And `NOT` at the head, or a stray brace, is a syntax error the same
 * way.
 *
 * So a user searching their own transcripts for `error:`, a URL, a Windows
 * path or a time of day was told, silently, that they had never written it.
 *
 * The fix is to stop passing syntax at all: every token is wrapped in a
 * double-quoted FTS5 phrase, with any embedded quote doubled, and joined by
 * whitespace — which FTS5 reads as an implicit AND. That also settles
 * `cats OR dogs`, which used to be a boolean and is now three words. Nothing
 * documented that boolean, and the sanitiser had already taken phrase
 * search, prefix search and negation away; keeping one operator by accident
 * is not a feature.
 */
describeIfSqlite('searching for what was actually typed', () => {
  let store2: ChatPersistence;

  const seed = (text: string): string => {
    const chat = store2.createChat('ws-1');
    store2.appendMessage(chat.id, 'user', [{ type: 'text', text }]);
    return chat.id;
  };

  beforeEach(() => {
    ({ store: store2 } = makeStore());
  });

  const finds = (text: string, query: string): boolean => {
    const id = seed(text);
    return store2.searchChats(query).some((r) => r.chatId === id);
  };

  it('finds a word followed by a colon', () => {
    expect(finds('left a TODO: fix the cap', 'TODO:')).toBe(true);
  });

  it('finds a URL', () => {
    expect(finds('served at http://localhost:5173 now', 'http://localhost:5173')).toBe(true);
  });

  it('finds a Windows path', () => {
    expect(finds('wrote C:\\Users\\oguz\\notes.md', 'C:\\Users\\oguz')).toBe(true);
  });

  it('finds a time of day', () => {
    expect(finds('the run started at 12:30 sharp', '12:30')).toBe(true);
  });

  it('finds text with an apostrophe', () => {
    expect(finds('said it is fine', "it's")).toBe(false);
    expect(finds("said it's fine", "it's fine")).toBe(true);
  });

  it('finds a phrase beginning with NOT', () => {
    expect(finds('the file was NOT found anywhere', 'NOT found')).toBe(true);
  });

  it('survives an unbalanced brace', () => {
    expect(finds('the template a}b broke', 'a}b')).toBe(true);
  });

  it('treats OR as a word, not an operator', () => {
    // A search box is not a query language, and nothing documented the
    // boolean. Both words have to be there now.
    expect(finds('cats and dogs', 'cats OR dogs')).toBe(false);
    expect(finds('cats OR dogs, either way', 'cats OR dogs')).toBe(true);
  });

  it('finds text the user typed with quotation marks in it', () => {
    // Each token is wrapped in a double-quoted phrase, so a quote the user
    // typed has to be doubled or the phrase it lands in ends early and the
    // whole expression is malformed.
    expect(finds('he said "hello" back', '"hello"')).toBe(true);
    expect(finds('he said "hello" back', 'said "hello"')).toBe(true);
    // The one that really needs the doubling: a single unclosed quote. Left
    // alone it opens a phrase that never ends and the whole expression is a
    // syntax error, which this code path reports as "no results".
    expect(finds('he said "hello" back', '"hello')).toBe(true);
  });

  it('still finds an ordinary two-word search', () => {
    expect(finds('cursor pagination for orders', 'pagination orders')).toBe(true);
  });

  it('still finds non-ASCII', () => {
    expect(finds('ekran g\u00f6r\u00fcnt\u00fcs\u00fc al\u0131nd\u0131', 'ekran g\u00f6r\u00fcnt\u00fcs\u00fc')).toBe(true);
  });

  it('a search with nothing in it finds nothing', () => {
    // Seeded so a single letter WOULD match if the guard let it through —
    // quoting each token grew a one-character query to three, which slipped
    // past a length check written for the typed text.
    seed('a b');
    expect(store2.searchChats('   ')).toEqual([]);
    expect(store2.searchChats('a'), 'a one-letter search ran a full scan').toEqual([]);
    expect(store2.searchChats('ab')).toEqual([]);
  });
});
