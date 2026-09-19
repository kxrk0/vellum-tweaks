import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-subagent-test' } }));

import { FileStateTracker } from './file-state-tracker';
import { lastAssistantText, subagentOutcome, narrowToolsForAgent, joinReport, childDeps } from './subagent-manager';
import { loadAgentDefs } from './agent-defs';
import type { Message } from '../providers/types';

describe('lastAssistantText', () => {
  it('returns the final assistant prose when the subagent ended on end_turn', () => {
    const history: Message[] = [
      { role: 'user', content: 'do it' },
      { role: 'assistant', content: [{ type: 'text', text: 'Here is the answer.' }] },
    ];
    expect(lastAssistantText(history)).toBe('Here is the answer.');
  });

  it('handles string-form assistant content', () => {
    const history: Message[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'plain string reply' },
    ];
    expect(lastAssistantText(history)).toBe('plain string reply');
  });

  it('scans back past a trailing tool_result user frame to the last assistant text', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'final summary' }] },
      // A trailing tool_result frame must not shadow the assistant answer.
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    ];
    expect(lastAssistantText(history)).toBe('final summary');
  });

  it('skips a tool_use-only assistant turn with no text and finds earlier prose', () => {
    const history: Message[] = [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: [{ type: 'text', text: 'earlier prose' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'r' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'read_file', input: {} }] },
    ];
    expect(lastAssistantText(history)).toBe('earlier prose');
  });

  it('returns undefined when there is no assistant text at all', () => {
    const history: Message[] = [{ role: 'user', content: 'only a user message' }];
    expect(lastAssistantText(history)).toBeUndefined();
  });
});

describe('childDeps', () => {
  /**
   * A child is a fresh agent, and two of the parent's deps are the parent's
   * own rather than the workspace's.
   *
   * `dispatch` builds the child from `{ ...parentDeps }`, so anything the
   * factory returns rides along. That is right for the workspace, the
   * terminal, the diff queue, CLAUDE.md, the rules. It is wrong for two:
   *
   *   fileStateTracker  records WHICH FILES HAVE BEEN READ, and read-before-
   *                     edit exists so the model does not guess at content it
   *                     has never seen. A child has its own history and has
   *                     seen nothing, so sharing the parent's tracker would
   *                     let it edit a file on the strength of a read that
   *                     happened in someone else's context. Sharing NOTHING is
   *                     worse still: the gate reads
   *                     `ctx.fileStateTracker && !hasBeenRead(…)`, so an
   *                     absent tracker is not a failure, it is no gate at all
   *                     — and `general-purpose` carries `tools: []`, which
   *                     means every write tool the mode permits.
   *
   *   compactor         is BOUND to an agent: `compact()` works on
   *                     `deps.agent`. Inherited, a child auto-compacting at
   *                     75% would rewrite the PARENT's transcript from inside
   *                     its own loop.
   */
  const parent = (over: Record<string, unknown> = {}): never =>
    ({
      provider: { id: 'anthropic' },
      apiKey: 'k',
      model: 'm',
      mode: { id: 'agent' },
      tools: [],
      workspace: { getRoot: () => '/w' },
      mainWindow: null,
      terminal: { run: async () => ({}) },
      claudemd: { marker: 'parent' },
      ...over,
    }) as never;

  it('gives the child a tracker of its own, not the parent\'s', () => {
    const parentTracker = new FileStateTracker();
    const child = childDeps(parent({ fileStateTracker: parentTracker }), {
      provider: {} as never,
      apiKey: 'k',
      model: 'm',
      mode: {} as never,
      tools: [],
      id: 'x',
    });
    expect(child.fileStateTracker).toBeDefined();
    expect(child.fileStateTracker).not.toBe(parentTracker);
  });

  it('gives it one even when the parent had none', () => {
    const child = childDeps(parent(), {
      provider: {} as never,
      apiKey: 'k',
      model: 'm',
      mode: {} as never,
      tools: [],
      id: 'x',
    });
    expect(child.fileStateTracker).toBeDefined();
  });

  it('does not hand it the compactor bound to the parent', () => {
    const child = childDeps(parent({ compactor: { marker: 'parent' } }), {
      provider: {} as never,
      apiKey: 'k',
      model: 'm',
      mode: {} as never,
      tools: [],
      id: 'x',
    });
    expect(child.compactor).toBeUndefined();
  });

  it('keeps what belongs to the workspace rather than to the parent', () => {
    const child = childDeps(parent(), {
      provider: {} as never,
      apiKey: 'k',
      model: 'm',
      mode: {} as never,
      tools: [],
      id: 'x',
    });
    expect((child.claudemd as unknown as { marker: string }).marker).toBe('parent');
    expect(child.workspace).toBeDefined();
    expect(child.terminal).toBeDefined();
  });

  it('still isolates history and refuses to nest', () => {
    const child = childDeps(parent({ chatPersistence: {}, subagentManager: {} }), {
      provider: {} as never,
      apiKey: 'k',
      model: 'm',
      mode: {} as never,
      tools: [],
      id: 'abc',
    });
    expect(child.chatPersistence).toBeUndefined();
    expect(child.subagentManager).toBeUndefined();
    expect(child.currentChatId).toBe('subagent-abc');
  });
});

describe('narrowToolsForAgent', () => {
  const tools = [
    { capability: 'read', definition: { name: 'read_file' } },
    { capability: 'read', definition: { name: 'search_files' } },
    { capability: 'write', definition: { name: 'write_to_file' } },
    { capability: 'execute', definition: { name: 'execute_command' } },
    { capability: 'interact', definition: { name: 'attempt_completion' } },
    { capability: 'interact', definition: { name: 'ask_followup_question' } },
  ];

  it('keeps the terminal tools even when the allowlist omits them', () => {
    // The built-in `explore` def lists read tools only, while its instructions
    // say to finish with attempt_completion. A plain name filter removed it,
    // so the subagent was told to call a tool it did not have.
    const out = narrowToolsForAgent(tools, ['read_file', 'search_files']).map(
      (t) => t.definition.name
    );
    expect(out).toContain('read_file');
    expect(out).toContain('search_files');
    expect(out).toContain('attempt_completion');
    expect(out).toContain('ask_followup_question');
  });

  it('still removes everything else the allowlist did not name', () => {
    const out = narrowToolsForAgent(tools, ['read_file']).map((t) => t.definition.name);
    expect(out).not.toContain('write_to_file');
    expect(out).not.toContain('execute_command');
    expect(out).not.toContain('search_files');
  });

  it('an empty allowlist means the whole mode-permitted set', () => {
    expect(narrowToolsForAgent(tools, [])).toHaveLength(tools.length);
  });

  it('does not mutate the input list', () => {
    const before = tools.length;
    narrowToolsForAgent(tools, ['read_file']);
    expect(tools).toHaveLength(before);
  });
});

describe('built-in explore def', () => {
  it('can call the tool its own instructions tell it to finish with', async () => {
    const defs = await loadAgentDefs(null);
    const explore = defs.find((d) => d.name === 'explore');
    expect(explore).toBeDefined();
    // The instruction and the tool list are written in different places and
    // drifted apart once already; this ties them together.
    expect(explore!.instructions).toContain('attempt_completion');

    const stub = [
      { capability: 'read', definition: { name: 'read_file' } },
      { capability: 'read', definition: { name: 'list_files' } },
      { capability: 'read', definition: { name: 'search_files' } },
      { capability: 'read', definition: { name: 'search_code' } },
      { capability: 'write', definition: { name: 'write_to_file' } },
      { capability: 'interact', definition: { name: 'attempt_completion' } },
    ];
    const names = narrowToolsForAgent(stub, explore!.tools).map((t) => t.definition.name);
    expect(names).toContain('attempt_completion');
    expect(names).not.toContain('write_to_file');
  });
});

describe('subagentOutcome', () => {
  it('reports a child that died on its first request as a failure, with the reason', () => {
    const o = subagentOutcome({ name: 'explore', lastError: '402 this model requires a subscription' });
    expect(o.status).toBe('error');
    expect(o.message).toContain('failed before producing anything');
    expect(o.message).toContain('subscription');
  });

  it('keeps the result when the child produced one, even if something errored along the way', () => {
    const o = subagentOutcome({ name: 'explore', lastText: 'three files', lastError: 'a tool failed' });
    expect(o.status).toBe('completed');
    expect(o.result).toBe('three files');
  });

  it('sends the prose along with a sign-off that only describes it', () => {
    const o = subagentOutcome({
      name: 'explore',
      completionResult: 'Listed and described all source files.',
      lastText: '* src/math.js: add and subtract\n* src/util/strings.js: titleCase',
    });
    expect(o.result).toContain('src/util/strings.js');
    expect(o.result).toContain('Listed and described');
  });

  it('does not repeat prose the sign-off already contains', () => {
    expect(joinReport('Report:\n* a.js: x\n* b.js: y', '* a.js: x\n* b.js: y')).toBe('Report:\n* a.js: x\n* b.js: y');
    expect(joinReport('done', undefined)).toBe('done');
    expect(joinReport(undefined, 'draft')).toBe('draft');
    expect(joinReport('  ', '')).toBeUndefined();
  });
});
