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

/**
 * A long settled conversation for the timeline bench (`?c=timeline`): `pairs`
 * user/assistant turns, each assistant turn one run of `steps` tool calls
 * between two paragraphs. The size is what makes a fold's cost visible — a
 * run's open and close move every turn below it in a virtualised list.
 */
const STEP_SHAPES: Array<[string, (i: number) => Record<string, unknown>, string]> = [
  ['read_file', (i) => ({ path: `src/main/tools/module-${i}.ts` }), '212 lines'],
  ['search_files', (i) => ({ path: 'src', regex: `handler${i}\\(` }), '6 matches in 3 files'],
  ['list_files', (i) => ({ path: `src/renderer/src/components/area-${i}` }), '14 entries'],
  ['execute_command', () => ({ command: 'npx vitest run src/main/tools' }), 'Test Files  12 passed (12)'],
];

export function demoConversation(pairs: number, steps: number) {
  const turns: Array<{ kind: 'user'; turn: UserTurn } | { kind: 'assistant'; turn: AssistantTurn }> = [];
  const toolCalls: Record<string, ToolCallView> = {};
  for (let p = 0; p < pairs; p++) {
    const at = now - (pairs - p) * 90_000;
    turns.push({
      kind: 'user',
      turn: { id: `u${p}`, text: `Question ${p + 1}: where does the read budget stop, and what is the model told about the rest of the file?`, ts: at },
    });
    const ids: string[] = [];
    for (let s = 0; s < steps; s++) {
      const [name, input, result] = STEP_SHAPES[s % STEP_SHAPES.length]!;
      const id = `p${p}s${s}`;
      ids.push(id);
      toolCalls[id] = { ...call(id, name, input(p * 100 + s), result), createdAt: at + 2_000 + s * 400 };
    }
    turns.push({
      kind: 'assistant',
      turn: {
        id: `a${p}`,
        thinking: '',
        text: '',
        toolCallIds: ids,
        body: [
          { kind: 'text', text: 'Reading the tool layer first, then the host that answers outlines.' },
          { kind: 'tools', ids },
          {
            kind: 'text',
            text:
              '`DEFAULT_WINDOW_LINES` is 500. A cut file comes back with the exact resume line and, ' +
              'when a language server can answer, the outline of the part it left out.\n\n' +
              '- An explicit range lifts the ceiling to 2,000 lines.\n- The gutter is padded to the widest number shown.',
          },
        ],
        streaming: false,
        startedAt: at + 1_000,
        endedAt: at + 1_000 + 7_000 + steps * 400,
      },
    });
  }
  return { turns, toolCalls };
}
