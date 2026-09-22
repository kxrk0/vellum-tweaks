import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { buildSessionReader } from './session-reader';

/**
 * `sessions` was offered on every CLI run and could only ever refuse.
 *
 * `AgentDeps.sessions` is set in exactly ONE place — `ipc/chat.ts`, the
 * desktop — and nothing in `src/cli` builds a `SessionControl`, so both CLI
 * paths and `vellum serve` carried the tool through the whole run and
 * answered `sessions: not available in this host`. Measured on the registry:
 * its definition is 1,036 characters, ~259 tokens on EVERY request, against
 * 13,831 characters for all seventeen — 7.5% of the tool surface spent on a
 * refusal.
 *
 * That is the shape `search_code` was REMOVED from the CLI for, and the
 * exclusion list says so one line above where this one is missing. But the
 * two are not the same case: semantic search needs a vector store nothing
 * there builds, while three of this tool's four actions are direct calls on
 * `ChatPersistence` — which the CLI opens, binds to the workspace and already
 * hands the Agent. It was one composition from working, which is the
 * skill-loader case, not the `search_code` one.
 *
 * So the READ half is lifted here and both hosts call it. `send` is not: it
 * needs live agents, which is exactly the part a terminal running one session
 * does not have.
 */

type Chat = {
  id: string;
  title: string;
  updated: number;
  workspaceId: string | null;
  archived?: boolean;
  messageCount: number;
};

const CHATS: Chat[] = [
  { id: 'aaaa1111', title: 'Survey the repo', updated: 300, workspaceId: 'w1', messageCount: 9 },
  { id: 'bbbb2222', title: 'Sa greeting', updated: 200, workspaceId: null, messageCount: 3 },
  { id: 'cccc3333', title: 'Old and filed', updated: 100, workspaceId: 'w1', archived: true, messageCount: 2 },
  // Two that share a prefix, and one that IS the other's prefix — a chat id is
  // a uuid and a model types the first few characters of one.
  { id: 'dd44', title: 'First of two', updated: 90, workspaceId: null, messageCount: 1 },
  { id: 'dd4455', title: 'Second of two', updated: 80, workspaceId: null, messageCount: 1 },
];

const persistence = {
  listAllChats: () => CHATS,
  loadHistory: (chatId: string) =>
    chatId === 'aaaa1111'
      ? [
          { role: 'user', content: [{ type: 'text', text: 'first question' }] },
          { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
          { role: 'user', content: [{ type: 'text', text: 'list every file' }] },
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Three files.' },
              { type: 'tool_use', name: 'list_files', input: {} },
            ],
          },
          // A tool_result frame: a user message with none of the user's words.
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'a b c' }] },
          // The same, carrying a call rather than a result — no words either.
          { role: 'user', content: [{ type: 'tool_use', name: 'read_file', input: {} }] },
        ]
      : [],
  searchChats: () => [
    { chatId: 'aaaa1111', snippet: 'three <mark>files</mark>' },
    // A hit in a chat the listing no longer reaches — deleted, or past the
    // lookup limit. It still has to render.
    { chatId: 'gone9999', snippet: 'older <mark>files</mark>' },
  ],
} as never;

describe('buildSessionReader', () => {
  const reader = buildSessionReader({
    persistence,
    current: () => 'bbbb2222',
  });

  it('lists the live chats and leaves the archived ones out', () => {
    expect(reader.list(10).map((c) => c.id)).toEqual(['aaaa1111', 'bbbb2222', 'dd44', 'dd4455']);
  });

  it('resolves a unique prefix and refuses an ambiguous one', () => {
    expect(reader.resolve('aaaa')).toBe('aaaa1111');
    expect(reader.resolve('zzz')).toBeNull();
    // Two chats start with it. Picking either would open the wrong
    // conversation under a name the model believed was unique.
    expect(reader.resolve('dd44')).toBe('dd44');
    expect(reader.resolve('dd4')).toBeNull();
  });

  it('and an exact id wins even when it is also a prefix of another', () => {
    // `dd44` IS `dd4455`'s prefix, so prefix matching alone finds two and
    // gives up — on the id the caller spelled out in full.
    expect(reader.resolve('dd4455')).toBe('dd4455');
  });

  it('reads turns with the tools each one used, dropping the frames with no words', () => {
    const turns = reader.read('aaaa1111', 10);
    expect(turns).toEqual([
      { role: 'user', text: 'first question' },
      { role: 'assistant', text: 'first answer' },
      { role: 'user', text: 'list every file' },
      { role: 'assistant', text: 'Three files.', tools: ['list_files'] },
    ]);
  });

  it('and takes the LAST turns, which are the ones worth reading', () => {
    // "What did that chat conclude" is the question; the opening of a long
    // conversation is the least useful answer to it.
    expect(reader.read('aaaa1111', 2).map((t) => t.text)).toEqual([
      'list every file',
      'Three files.',
    ]);
  });

  it('searches, and names the chat each hit came from', () => {
    expect(reader.search('files', 5)).toEqual([
      { chatId: 'aaaa1111', title: 'Survey the repo', snippet: 'three <mark>files</mark>' },
      // A hit the listing cannot name is still a hit. Rendering `undefined`
      // as a title is how a real result reads as a broken one.
      { chatId: 'gone9999', title: '(untitled)', snippet: 'older <mark>files</mark>' },
    ]);
  });

  it('says a chat is running only when the host can tell it', () => {
    // A terminal has one live session — its own. Answering `running: true`
    // for every row would be a claim the CLI cannot make; answering false for
    // the session asking is worse, because that one is provably running.
    expect(reader.list(10).find((c) => c.id === 'bbbb2222')!.running).toBe(true);
    expect(reader.list(10).find((c) => c.id === 'aaaa1111')!.running).toBe(false);

    const withMap = buildSessionReader({
      persistence,
      current: () => 'bbbb2222',
      isRunning: (id) => id === 'aaaa1111',
    });
    expect(withMap.list(10).find((c) => c.id === 'aaaa1111')!.running).toBe(true);
  });

  it('names the workspace when the host can, and says nothing when it cannot', () => {
    expect(reader.list(10)[0]!.workspaceName).toBeNull();
    const named = buildSessionReader({
      persistence,
      current: () => null,
      workspaceName: (id) => (id === 'w1' ? 'aga' : null),
    });
    expect(named.list(10)[0]!.workspaceName).toBe('aga');
  });

  it('answers empty rather than throwing when there is no persistence', () => {
    // The CLI degrades to no database on an ABI mismatch, by design.
    const none = buildSessionReader({ persistence: null, current: () => null });
    expect(none.list(10)).toEqual([]);
    expect(none.read('x', 5)).toEqual([]);
    expect(none.search('x', 5)).toEqual([]);
    expect(none.resolve('x')).toBeNull();
  });
});

describe('both hosts go through it', () => {
  const read = (rel: string) =>
    stripComments(fs.readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8'));

  it('the desktop composes the reader rather than keeping a second copy', () => {
    const src = read('main/ipc/chat.ts');
    expect(src).toMatch(/buildSessionReader\(/);
    // The hand-written read half is what drifted from the CLI by existing at
    // all; a second copy here is the thing this module removes.
    expect(src).not.toMatch(/const all = chatPersistence\.listAllChats\(500\);/);
  });

  it('and the CLI builds one at last, so the tool can answer', () => {
    // `sessions:` alone matches a renamed field, a comment and a type, and
    // `AgentDeps.sessions` is the one place that reaches the model — so this
    // follows the value: composed from the reader, BOUND to `SessionControl`,
    // and that binding is what the deps literal hands over.
    //
    // The annotation is the load-bearing part and it is why this asks for it
    // rather than for any one member. `remove` was missing from this literal
    // for as long as the tool has been on the CLI, and `agentDeps` is declared
    // `Record<string, unknown>` against a constructor cast to
    // `new (deps: unknown)`, so nothing compared it to anything. With the
    // annotation the compiler refuses the next omission by itself, which is a
    // better gate than a second one here naming members by hand.
    const src = read('cli/bridge/agent-bridge.ts');
    const at = src.indexOf('...buildSessionReader(');
    expect(at, 'the CLI no longer composes the shared reader').toBeGreaterThan(0);

    const decl = src.slice(Math.max(0, at - 200), at);
    const bound = /const\s+(\w+)\s*:\s*SessionControl\s*=\s*\{\s*$/.exec(decl);
    expect(bound, 'the composed control is not bound to SessionControl').not.toBeNull();

    expect(src).toMatch(new RegExp(`[\\s{]sessions:\\s*${bound![1]}[,\\s]`));
  });

  it('and its send refuses by name rather than reporting success', () => {
    // A terminal has no live agents to steer. Answering `ok` and dropping the
    // message is the worse half of the gap this closes.
    const src = read('cli/bridge/agent-bridge.ts');
    const at = src.indexOf('...buildSessionReader(');
    const body = src.slice(at, at + 900);
    expect(body).toMatch(/send: async/);
    expect(body).toMatch(/ok: false/);
  });

  it('and `sessions` is offered where a control exists and not where none does', () => {
    // It is not in the flat exclusion set, because it is not a property of
    // terminals: the REPL builds a real control and `vellum task` opens no
    // database at all, so the shared list takes the answer as an argument.
    const owner = read('cli/bridge/cli-tools.ts');
    const at = owner.indexOf('NON_CLI_TOOL_NAMES');
    const flat = owner.slice(at, owner.indexOf(']', at));
    expect(flat).toContain('search_code');
    expect(flat).not.toContain("'sessions'");

    // `[\s\S]*?` and not `[^)]*`: the task call wraps `toolsForMode(mode)`,
    // so a paren-free window never reaches its options object.
    expect(read('cli/bridge/agent-bridge.ts')).toMatch(/cliTools\([\s\S]*?sessions:\s*true/);
    expect(read('cli/sub-commands/task.ts')).toMatch(/cliTools\([\s\S]*?sessions:\s*false/);
  });
});
