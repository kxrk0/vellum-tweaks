import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { ChatPersistence, workspaceIdFromPath } from './chat-store';
import { migrate } from './db';

/**
 * better-sqlite3 is a native module compiled against a specific NODE_MODULE_VERSION.
 * The `postinstall` hook (`electron-builder install-app-deps`) rebuilds it for
 * Electron's Node ABI. When a developer's *system* Node is on a different ABI
 * (e.g. Node 22+ locally vs. Electron 33's Node 20 ABI), the binary can't load.
 * CI runs Node 20 which matches Electron 33, so this skip never fires there —
 * it only protects local dev so `npm test` doesn't fail with an opaque module-
 * version error.
 */
/** Host-Node-ABI binding saved by scripts/rebuild-native.mjs — lets this
 *  suite RUN on dev machines where the stock binding is Electron-ABI,
 *  instead of skipping. */
const hostBinding = ((): string | undefined => {
  try {
    const path = require('node:path') as typeof import('node:path');
    const fs = require('node:fs') as typeof import('node:fs');
    const pkgDir = path.dirname(require.resolve('better-sqlite3/package.json'));
    const candidate = path.join(pkgDir, 'host-prebuild', 'better_sqlite3.node');
    return fs.existsSync(candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
})();

function openMemoryDb(): Database.Database {
  return hostBinding
    ? new Database(':memory:', { nativeBinding: hostBinding })
    : new Database(':memory:');
}

const nativeSqliteAvailable = (() => {
  try {
    openMemoryDb().close();
    return true;
  } catch {
    return false;
  }
})();

const describeIfSqlite = nativeSqliteAvailable ? describe : describe.skip;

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


  describe('getAIAuthorshipForFile', () => {
    it('finds write_to_file tool uses across sessions', () => {
      const session = store.createChat('ws-1');
      store.updateChat(session.id, { model: 'claude-sonnet-4-6' });
      store.appendMessage(session.id, 'user', [{ type: 'text', text: 'edit foo.ts' }]);
      store.appendMessage(session.id, 'assistant', [
        { type: 'text', text: 'sure' },
        {
          type: 'tool_use',
          id: 'tool_1',
          name: 'write_to_file',
          input: { path: 'src/foo.ts', content: '...' },
        },
      ]);

      const entries = store.getAIAuthorshipForFile('src/foo.ts');
      expect(entries).toHaveLength(1);
      expect(entries[0]!.sessionId).toBe(session.id);
      expect(entries[0]!.model).toBe('claude-sonnet-4-6');
    });

    it('matches compose_changes batches and ignores unrelated paths', () => {
      const session = store.createChat('ws-1');
      store.appendMessage(session.id, 'assistant', [
        {
          type: 'tool_use',
          id: 't',
          name: 'compose_changes',
          input: {
            changes: [
              { path: 'src/a.ts', content: '' },
              { path: 'src/b.ts', content: '' },
            ],
          },
        },
      ]);

      const aHits = store.getAIAuthorshipForFile('src/a.ts');
      const cHits = store.getAIAuthorshipForFile('src/c.ts');
      expect(aHits).toHaveLength(1);
      expect(cHits).toHaveLength(0);
    });

    it('deduplicates identical (line, session, turn) entries', () => {
      const session = store.createChat('ws-1');
      // Two compose_changes blocks both touching the same path in one turn.
      store.appendMessage(session.id, 'assistant', [
        {
          type: 'tool_use',
          id: 't1',
          name: 'compose_changes',
          input: { changes: [{ path: 'src/x.ts', content: '' }] },
        },
        {
          type: 'tool_use',
          id: 't2',
          name: 'compose_changes',
          input: { changes: [{ path: 'src/x.ts', content: '' }] },
        },
      ]);

      expect(store.getAIAuthorshipForFile('src/x.ts')).toHaveLength(1);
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

describeIfSqlite('ui_meta (replay metadata)', () => {
  let store: ChatPersistence;

  beforeEach(() => {
    ({ store } = makeStore());
  });

  it('round-trips tool displays and turn verify payloads', () => {
    const chat = store.createChat('ws-1');
    const display = { kind: 'image', mediaType: 'image/png', base64: 'aGk=', caption: 'shot' };
    const verify = [{ stage: 'typecheck', status: 'pass' }];
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', display);
    store.saveUiMeta(chat.id, 'turn', '0', verify);

    const rows = store.loadUiMeta(chat.id);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.scope === 'tool')?.payload).toEqual(display);
    expect(rows.find((r) => r.scope === 'turn')?.payload).toEqual(verify);
  });

  it('replaces on the same key — later verify rounds win', () => {
    const chat = store.createChat('ws-1');
    store.saveUiMeta(chat.id, 'turn', '0', [{ stage: 'typecheck', status: 'fail' }]);
    store.saveUiMeta(chat.id, 'turn', '0', [{ stage: 'typecheck', status: 'pass' }]);
    const rows = store.loadUiMeta(chat.id);
    expect(rows).toHaveLength(1);
    expect((rows[0]!.payload as Array<{ status: string }>)[0]!.status).toBe('pass');
  });

  it('deleteChat sweeps its ui_meta rows', () => {
    const chat = store.createChat('ws-1');
    store.saveUiMeta(chat.id, 'tool', 'toolu_1', { kind: 'image' });
    store.deleteChat(chat.id);
    expect(store.loadUiMeta(chat.id)).toHaveLength(0);
  });

  it('countAssistantRows counts only assistant messages', () => {
    const chat = store.createChat('ws-1');
    store.appendMessage(chat.id, 'user', 'hi');
    store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'hello' }]);
    store.appendMessage(chat.id, 'assistant', [{ type: 'text', text: 'again' }]);
    expect(store.countAssistantRows(chat.id)).toBe(2);
  });
});
