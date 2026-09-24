import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-subagent-test' } }));

import { FileStateTracker } from './file-state-tracker';
import {
  lastAssistantText,
  subagentOutcome,
  narrowToolsForAgent,
  toolsForChild,
  instructionsForChild,
  joinReport,
  childDeps,
  sanitizeModelOverride,
  modelKnownTo,
} from './subagent-manager';
import { loadAgentDefs } from './agent-defs';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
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

/**
 * A child may not hold a tool its HOST removed.
 *
 * `dispatch` built the child's tools from `toolsForMode(mode, mcp)` — the
 * registry — and the parent's own list is where every host's removals live,
 * so the narrowing went around them. Measured on the CLI, which strips three:
 * the parent runs with 14 of the registry's 17, and a dispatched
 * `general-purpose` child came back with all three revived — `search_code`,
 * `take_screenshot`, `browser`. `explore` got `search_code` back too, the one
 * tool the CLI removed BECAUSE the model kept taking it as the exit from a
 * failed `search_files` and losing a turn to it (three such failures across 27
 * runs, 8% of all tool calls, per that exclusion's own comment).
 *
 * Only `agent` and `design` carry `new_task`, and both carry the whole
 * registry, so intersecting with the parent can only remove what the host
 * removed — never a mode's own narrowing.
 */
describe('toolsForChild', () => {
  const modeTools = [
    { capability: 'read', definition: { name: 'read_file' } },
    { capability: 'read', definition: { name: 'search_files' } },
    { capability: 'read', definition: { name: 'search_code' } },
    { capability: 'write', definition: { name: 'write_to_file' } },
    { capability: 'subagent', definition: { name: 'new_task' } },
    { capability: 'interact', definition: { name: 'attempt_completion' } },
    { capability: 'read', definition: { name: 'mcp__probe__ping' } },
  ];
  // What the CLI bridge actually hands the parent Agent: the registry minus
  // its own exclusions. MCP tools are merged per TURN and are never in it.
  const hostTools = modeTools.filter(
    (t) => t.definition.name !== 'search_code' && !t.definition.name.startsWith('mcp__')
  );

  it('does not hand back a tool the host took away', () => {
    const names = toolsForChild(modeTools, hostTools, [
      'read_file',
      'search_files',
      'search_code',
    ]).map((t) => t.definition.name);

    expect(names, 'the host removed it and the child got it back').not.toContain('search_code');
    expect(names).toContain('read_file');
    expect(names).toContain('search_files');
  });

  it('keeps an MCP tool, which is merged per turn and never in the host list', () => {
    const names = toolsForChild(modeTools, hostTools, []).map((t) => t.definition.name);
    expect(names).toContain('mcp__probe__ping');
  });

  it('still drops the dispatch tools, so a child cannot nest', () => {
    const names = toolsForChild(modeTools, modeTools, []).map((t) => t.definition.name);
    expect(names).not.toContain('new_task');
  });

  it('still keeps the terminal tools past an allowlist that omits them', () => {
    const names = toolsForChild(modeTools, modeTools, ['read_file']).map(
      (t) => t.definition.name
    );
    expect(names).toContain('attempt_completion');
    expect(names).not.toContain('write_to_file');
  });

  it('takes the whole permitted set when the def names none', () => {
    const names = toolsForChild(modeTools, modeTools, []).map((t) => t.definition.name);
    expect(names).toContain('write_to_file');
    expect(names).toContain('search_code');
  });
});

/**
 * And it is not told to use one either.
 *
 * A def names its tools twice — in `tools:` and in the prose of
 * `instructions` — and the prose cannot know which host it will run on.
 * `explore` says "Use `search_code` when the request describes behaviour",
 * which on the CLI is an invitation to call a tool that is not there. The
 * declared list against the granted list says so exactly, with no scanning of
 * the prose, and it covers a user's own `.vellum/agents/*.md` the same way.
 */
describe('instructionsForChild', () => {
  it('says which declared tools this host does not have', () => {
    const out = instructionsForChild(
      { instructions: 'Use search_code for behaviour.', tools: ['read_file', 'search_code'] },
      ['read_file', 'attempt_completion']
    );
    expect(out).toContain('Use search_code for behaviour.');
    expect(out).toContain('search_code');
    expect(out).toMatch(/not available/i);
  });

  it('adds nothing when the host has everything the def declared', () => {
    const instructions = 'Use search_code for behaviour.';
    const out = instructionsForChild(
      { instructions, tools: ['read_file', 'search_code'] },
      ['read_file', 'search_code', 'attempt_completion']
    );
    expect(out).toBe(instructions);
  });

  it('adds nothing for a def that declares no tools', () => {
    // An empty list means "everything the mode permits", so there is nothing
    // it asked for and did not get.
    const instructions = 'Do the work.';
    expect(instructionsForChild({ instructions, tools: [] }, ['read_file'])).toBe(instructions);
  });
});

/**
 * And `dispatch` has to USE them.
 *
 * Both functions are pure and tested above, which says nothing about the one
 * call site. The old line read `toolsForMode(mode, parentDeps.mcp)` and was
 * correct in isolation — what was wrong is that it never consulted the
 * parent. Comments are stripped first, because the paragraph explaining this
 * names every symbol the gate looks for.
 */
describe('dispatch is wired to both', () => {
  const src = stripComments(
    fs.readFileSync(path.join(__dirname, 'subagent-manager.ts'), 'utf-8')
  );

  it('builds the child tool list from the PARENT list, not the registry', () => {
    // The call nests `toolsForMode(baseMode, parentDeps.mcp)`, so a
    // `[^)]*` window stops at the wrong bracket.
    expect(src).toMatch(/toolsForChild\([\s\S]{0,200}?parentDeps\.tools/);
    expect(
      src,
      'the registry is narrowed straight into the child again'
    ).not.toMatch(/narrowToolsForAgent\(\s*toolsForMode\(/s);
  });

  it('builds the child addon through instructionsForChild', () => {
    expect(src).toMatch(/systemPromptAddon:[\s\S]{0,200}instructionsForChild\(/);
    expect(src, 'the raw instructions go in unqualified').not.toMatch(
      /systemPromptAddon: \[baseMode\.systemPromptAddon, def\.instructions\]/
    );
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

/**
 * A `model` that names an AGENT is the type repeated, not a model.
 *
 * `new_task` declares `subagent_type` and `model` side by side, and the second
 * reads "`inherit` (default), `fast`, or a literal model id". A model put the
 * TYPE in it, the harness took it verbatim, and this machine's audit log holds
 * what came back:
 *
 *   {"provider":"ollama","model":"general-purpose","chatId":"subagent-5f3a33…",
 *    "status":"error","errorKind":"model-not-found"}
 *
 * One dispatch spent to be told the model does not exist. No real model id is
 * an agent name, so the repeat is recognisable with certainty — and even for a
 * custom agent named after a model, inheriting the parent's is a working turn
 * where the alternative is a guaranteed failure.
 *
 * It is the same class `tool-aliases.ts` and `repairNearMissFields` exist for,
 * one level down: there the KEY is wrong, here the VALUE is.
 */
describe('sanitizeModelOverride', () => {
  const defs = [{ name: 'explore' }, { name: 'general-purpose' }, { name: 'reviewer' }];

  it('drops an override that names the agent instead of a model', () => {
    expect(sanitizeModelOverride('general-purpose', defs)).toBeUndefined();
    expect(sanitizeModelOverride('explore', defs)).toBeUndefined();
  });

  it('keeps a real model id', () => {
    expect(sanitizeModelOverride('gpt-oss:120b', defs)).toBe('gpt-oss:120b');
    expect(sanitizeModelOverride('anthropic/claude-sonnet-4.5', defs)).toBe(
      'anthropic/claude-sonnet-4.5'
    );
  });

  it('keeps the two words the schema itself names', () => {
    // `inherit` and `fast` are resolved downstream; an agent called `fast`
    // must not take the keyword away from the caller.
    expect(sanitizeModelOverride('inherit', defs)).toBe('inherit');
    expect(sanitizeModelOverride('fast', [...defs, { name: 'fast' }])).toBe('fast');
  });

  it('ignores case and surrounding space, as the dispatch already did', () => {
    expect(sanitizeModelOverride('  General-Purpose  ', defs)).toBeUndefined();
    expect(sanitizeModelOverride('  gpt-oss:120b  ', defs)).toBe('gpt-oss:120b');
  });

  it('answers undefined for nothing, so the caller falls through to the def', () => {
    expect(sanitizeModelOverride(undefined, defs)).toBeUndefined();
    expect(sanitizeModelOverride('   ', defs)).toBeUndefined();
  });

  it('and dispatch resolves its override through it', () => {
    // The helper can be right and reach nobody: a mutation that put the raw
    // `modelOverride` back in the dispatch survived every case above.
    const src = stripComments(
      fs.readFileSync(path.join(process.cwd(), 'src', 'main', 'agent', 'subagent-manager.ts'), 'utf-8')
    );
    // Anchored on `def.model`, not on `const wanted`: the helper's own body
    // opens with a `const wanted` and sits above the class, so the first
    // match is the wrong line and the gate reads as red on correct code.
    const line = src.split(String.fromCharCode(10)).find((l) => /def\.model/.test(l)) ?? '';
    expect(line, 'dispatch resolves no model at all').not.toBe('');
    expect(line, 'dispatch takes the override verbatim again').toMatch(/sanitizeModelOverride\(/);
  });
});

describe('a model override the provider cannot serve', () => {
  // gpt-oss:120b on Ollama Cloud sent `default` and `gpt-4` as subagent
  // models in one eval run (2026-09-25); both children died on a 404 before
  // producing anything, and the parent had nothing to act on.
  const ollama = {
    models: [{ id: 'gpt-oss:120b-cloud' }],
    metaFor: (id: string) => (['gpt-oss:120b-cloud', 'gemma4:31b'].includes(id) ? { id } : undefined),
  };

  it('reads `default` as the schema word it is — inherit', () => {
    expect(sanitizeModelOverride('default', [])).toBeUndefined();
    expect(sanitizeModelOverride('Default', [])).toBeUndefined();
  });

  it("keeps a model the provider lists, and the parent's own", () => {
    expect(modelKnownTo(ollama, 'gemma4:31b', 'gpt-oss:120b')).toBe(true);
    expect(modelKnownTo(ollama, 'gpt-oss:120b', 'gpt-oss:120b')).toBe(true);
  });

  it("drops another provider's model rather than dispatch a child that cannot start", () => {
    expect(modelKnownTo(ollama, 'gpt-4', 'gpt-oss:120b')).toBe(false);
    expect(modelKnownTo({ models: [{ id: 'a' }] }, 'b', 'a')).toBe(false);
  });
});
