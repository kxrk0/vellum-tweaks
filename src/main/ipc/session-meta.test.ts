import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * `chats` has carried `provider`, `model` and `mode` since the schema was
 * written, and the cold-switch path reads all three back — the comment above it
 * says "restore provider/model/mode from the session row", and the code is
 * `if (session.provider) … if (session.model) … if (session.mode) …`.
 *
 * Every one of them was NULL. `ChatPersistence.updateChat` was built, its
 * statement prepared, and called by nothing. Measured on this machine's own
 * database, the day this was found: ten chats, ten nulls, so the analysis I was
 * running — "how did design mode behave" — could not be answered either.
 *
 * The restore was therefore dead code that silently did nothing. Coming back to
 * a chat you had run in plan mode on one model put you in whatever mode and
 * model you had used last somewhere else, with that chat's transcript in front
 * of you and nothing on screen saying so. It only shows on a COLD switch, which
 * is why it lasted: inside the six-session LRU the parked instance carries its
 * own settings and everything looks right.
 */
const src = (p: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', '..', p), 'utf8');

describe('a chat records what it ran with', () => {
  const chat = src('main/ipc/chat.ts');

  it('has one place that writes the trio', () => {
    expect(chat).toContain('function persistSessionMeta(): void {');
    expect(chat).toContain('chatPersistence.updateChat(currentChatId, {');
  });

  it('writes it when the agent is born, not only when something changes', () => {
    // Most chats never change mode or model — which is exactly why every row
    // on this machine held three nulls.
    const ensure = chat.slice(chat.indexOf('async function ensureAgent'));
    const body = ensure.slice(0, ensure.indexOf('\n  }'));
    expect(body).toContain('persistSessionMeta();');
  });

  it('writes it on an explicit mode change', () => {
    const h = chat.slice(chat.indexOf('IPC.Chat.ChangeMode'));
    // Slice to the handler's OWN terminator: an inner `});` closes
    // `agent.updateDeps({...})` well before the end of the body.
    expect(h.slice(0, h.indexOf('\n  });'))).toContain('persistSessionMeta();');
  });

  it('writes it on an explicit model change, beside the global last-used', () => {
    const h = chat.slice(chat.indexOf('IPC.Chat.ChangeModel'));
    const body = h.slice(0, h.indexOf('\n  });'));
    // appSettings is "what I used last anywhere"; the chat row is "what THIS
    // conversation ran with". The cold switch reads the second one.
    expect(body).toContain('saveAppSettings({ lastProvider: provider, lastModel: model });');
    expect(body).toContain('persistSessionMeta();');
  });

  it('survives a chat deleted underneath it', () => {
    const fn = chat.slice(chat.indexOf('function persistSessionMeta'));
    const body = fn.slice(0, fn.indexOf('\n  }'));
    expect(body).toContain('if (!chatPersistence || !currentChatId) return;');
    expect(body).toContain('catch');
  });

  it('the cold switch that reads them back is still there', () => {
    // If this ever goes, the write above becomes pointless — they are one
    // feature with two halves in different files.
    expect(chat).toContain('if (session.mode) currentMode = session.mode as ModeId;');
  });
});

describe('the store can take the write', () => {
  const store = src('main/persistence/chat-store.ts');

  it('updateChat leaves a field alone when it is not given one', () => {
    // COALESCE is what makes a partial write safe, so a caller may send only
    // what it knows.
    expect(store).toContain('mode = COALESCE(@mode, mode)');
    expect(store).toContain('model = COALESCE(@model, model)');
    expect(store).toContain('provider = COALESCE(@provider, provider)');
  });
});
