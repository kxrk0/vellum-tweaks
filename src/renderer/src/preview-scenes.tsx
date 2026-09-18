import type { AssistantTurn, UserTurn, ToolCallView } from './stores/chat';

/**
 * Scenes for the component bench.
 *
 * These are DEMO contents driven through the real components — the renderer,
 * the stylesheet and the tool cards are the ones that ship. Nothing here is
 * taken from a real conversation: the chats on this machine are the user's own
 * client projects, and a launch video is not the place for somebody's private
 * work.
 */

const now = Date.now();

export const demoUserTurn: UserTurn = {
  id: 'u1',
  text: 'The read budget cuts long files at 500 lines. Where is that decided, and what does the model get told about the rest?',
  ts: now - 42_000,
};

/** The real `ToolCallView` shape: `partialJson` is what streams, `finalInput`
 *  is what it parsed to. Written the way the store writes it so the cards
 *  render exactly as they do in the app. */
function call(
  id: string,
  name: string,
  input: Record<string, unknown>,
  result: string
): ToolCallView {
  return {
    id,
    name,
    partialJson: JSON.stringify(input),
    finalInput: input,
    status: 'success',
    result,
    createdAt: now - 38_000,
  };
}

export const demoToolCalls: Record<string, ToolCallView> = {
  t1: call('t1', 'search_code', { query: 'read budget default window lines' }, '4 matches in 2 files'),
  t2: call(
    't2',
    'read_file',
    { path: 'src/main/tools/file-ops.ts', start_line: 540, end_line: 640 },
    '101 lines'
  ),
  t3: call(
    't3',
    'read_file',
    { path: 'src/main/lsp/lsp-host.ts' },
    '500 lines of 640 — outline appended'
  ),
};

export const demoAssistantTurn: AssistantTurn = {
  id: 'a1',
  thinking: '',
  text: '',
  toolCallIds: ['t1', 't2', 't3'],
  body: [
    {
      kind: 'thinking',
      text: 'The cut is a constant, but the interesting part is what replaces what it drops.',
      startedAt: now - 40_000,
      endedAt: now - 34_000,
    },
    { kind: 'tools', ids: ['t1', 't2', 't3'] },
    {
      kind: 'text',
      text:
        '`DEFAULT_WINDOW_LINES` in `tools/file-ops.ts` — 500 lines, and it leaves 92% of this ' +
        "repository's files whole.\n\n" +
        'What matters is the other 8%. A cut file comes back with the exact resume line and, ' +
        'when a language server can answer, the file\'s symbols with their line numbers — so the ' +
        'model chooses a range instead of guessing one. Asking for a range explicitly lifts the ' +
        'ceiling to 2,000: the budget exists to make it choose, not to overrule it.',
    },
  ],
  // Left STREAMING on purpose. A settled turn folds its steps under
  // "Worked for 41s"; the run with its steps open is the thing worth
  // showing, and it is what the reader actually watches while it happens.
  streaming: true,
  startedAt: now - 41_000,
};

/** The project brain, as it exists on disk for this repository. */
export const brainSections = [
  { name: 'map.md', line: 'src/main/agent — 50 files · entry modes.ts', claims: 23 },
  { name: 'seams.md', line: 'Where two subsystems meet, and on whose terms', claims: 31 },
  { name: 'decisions.md', line: 'What was chosen here, and what it cost', claims: 18 },
  { name: 'pitfalls.md', line: 'What has already failed on this machine', claims: 12 },
  { name: 'symbols.md', line: '2,308 names, each with the line it lives on', claims: 2308 },
  { name: 'commands.md', line: 'The commands this repository actually answers to', claims: 9 },
  { name: 'danger.md', line: 'What not to touch without reading first', claims: 6 },
];
