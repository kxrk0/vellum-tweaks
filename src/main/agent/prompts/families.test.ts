import { describe, it, expect } from 'vitest';
import { familyContract } from './families';
import { buildSystemPrompt } from './system';
import { MODES } from '../modes';

const text = (family: 'anthropic' | 'openai' | 'generic') => familyContract(family).join('\n');

describe('familyContract', () => {
  it('gives every family the same identity and honesty rules', () => {
    for (const family of ['anthropic', 'openai', 'generic'] as const) {
      const body = text(family);
      expect(body).toContain('You operate in Vellum Code.');
      expect(body).toContain('<honesty>');
      expect(body).toContain('<completion_discipline>');
      // The shell replaced ~34 wrapper tools — every family has to know.
      expect(body).toContain('execute_command');
    }
  });

  it('only spells out tool names for the tier that gets them wrong', () => {
    // Claude respects the published schema; warning it costs tokens and
    // implies a distrust that shows up in the output.
    expect(text('anthropic')).not.toContain('<tool_names>');
    expect(text('openai')).not.toContain('<tool_names>');
    expect(text('generic')).toContain('<tool_names>');
    expect(text('generic')).toContain('replace_in_file');
  });

  /**
   * Measured on 448 real tool calls across seven conversations: 408 of the
   * 423 assistant messages that called a tool called exactly ONE (96.5%),
   * while 37 of 47 consecutive edit pairs hit the SAME file — the longest
   * chain was five edits to one file, five separate turns — and 42 of 43
   * consecutive `write_to_file` pairs hit DIFFERENT files, one new file per
   * turn while scaffolding.
   *
   * The harness was never the limit: `partitionToolBatches` runs independent
   * reads through `Promise.all` and makes every write or shell call a
   * sequential barrier in place, so order is preserved and a read after a
   * write still sees it. The old rule — "anything that changes state goes
   * alone" — was what cost those turns, and a model reads it as one edit per
   * message even though `edits: [{search, replace}]` carries several.
   */
  it('tells the weak tier what to batch, not only what to keep apart', () => {
    const generic = text('generic');
    expect(generic).toContain('Batch what does not depend on a result');
    // The two shapes the measurement found, each named so the model can act.
    expect(generic).toContain('SAME file are several items in ONE `replace_in_file` call');
    expect(generic).toContain('Several NEW files go in ONE message');
    // A command's output decides the next call, so that one still stands alone.
    expect(generic).toContain('`execute_command` goes alone');
    expect(generic).not.toContain('One tool call per message');
    expect(text('anthropic')).toContain('Batch independent tool calls');
    expect(text('openai')).not.toContain('One tool call per message');
  });

  it('tells a model that cannot batch to send one call', () => {
    // `supportsParallelToolUse` has been declared per model since the
    // catalogue existed and nothing read it, so a model that can only send one
    // call at a time was told to batch anyway.
    const single = familyContract('generic', undefined, false).join('\n');
    expect(single).toContain('One tool call per message');
    expect(single).not.toContain('Several NEW files go in ONE message');
    // The one batching that is still a SINGLE call stays available to it.
    expect(single).toContain('ONE `replace_in_file` call');
  });

  /**
   * The case that used to sit here asked the prompt to name `write_file` in
   * its failing-alias list. Two remedies were applied to one observation and
   * they contradicted each other: `TOOL_ALIASES` maps `write_file` to
   * `write_to_file` — added the same day, and held by
   * `tool-aliases.test.ts` — so `executeTool` resolves it, while the prompt
   * went on telling the model it fails. The map is the remedy that costs
   * nothing per turn and actually saves the call; the prompt line was a false
   * statement shipped on every request. `alias-truth.test.ts` now holds the
   * seam between the two.
   */

  it('tells the weak tier the web tools exist', () => {
    // They sit in the schema with no prose anywhere; a model that has not
    // been told about them guesses at an API surface instead of reading it.
    expect(text('generic')).toContain('web_search');
    expect(text('generic')).toContain('web_fetch_markdown');
  });

  it('keeps the terse family shorter than the explicit one', () => {
    expect(text('anthropic').length).toBeLessThan(text('generic').length);
  });

  it('points every family at the explore subagent for repo-wide questions', () => {
    for (const family of ['anthropic', 'openai', 'generic'] as const) {
      expect(text(family)).toContain('subagent_type: "explore"');
    }
  });

  it('teaches durable memory through AGENTS.md, not a memory tool', () => {
    for (const family of ['anthropic', 'openai', 'generic'] as const) {
      expect(text(family)).toContain('AGENTS.md');
      expect(text(family)).not.toContain('save_to_memory');
    }
  });
});

describe('buildSystemPrompt', () => {
  const base = { mode: MODES.agent, workspaceRoot: 'C:/work/app' };

  it('names the model in the opening line, and stays whole without one', () => {
    expect(buildSystemPrompt({ ...base, modelName: 'claude-opus-5' })).toContain(
      'powered by claude-opus-5'
    );
    expect(buildSystemPrompt(base)).toContain('You are an AI coding assistant.');
  });

  it('never restates the tool list — those travel in the API tools field', () => {
    const prompt = buildSystemPrompt({ ...base, family: 'anthropic' });
    expect(prompt).not.toContain('Tools available this turn');
  });

  it('defaults to the explicit contract when no family is given', () => {
    expect(buildSystemPrompt(base)).toContain('<tool_names>');
  });

  it('names installed skills so the model knows what run_skill can load', () => {
    const prompt = buildSystemPrompt({
      ...base,
      family: 'anthropic',
      skills: [{ id: 'deploy', description: 'Ship to production' }],
    });
    expect(prompt).toContain('## Available skills');
    expect(prompt).toContain('`deploy` — Ship to production');
  });

  it('tells the model to load a matching skill BEFORE the work, not after', () => {
    const prompt = buildSystemPrompt({
      ...base,
      family: 'anthropic',
      skills: [{ id: 'deploy', description: 'Ship to production' }],
    });
    // A list alone reads as "these exist". The instruction is what turns a
    // skill into a procedure that actually runs.
    expect(prompt).toContain('BEFORE you start');
    expect(prompt).toContain('run_skill');
  });

  it("states a skill's own scope so the model can match it to the work", () => {
    const prompt = buildSystemPrompt({
      ...base,
      family: 'anthropic',
      skills: [
        {
          id: 'vellum-design',
          description: 'Use before writing any UI',
          paths: ['**/*.tsx', '**/*.css'],
        },
      ],
    });
    expect(prompt).toContain('(applies to **/*.tsx, **/*.css)');
  });

  it('omits the skills section entirely when none are installed', () => {
    expect(buildSystemPrompt({ ...base, family: 'anthropic', skills: [] })).not.toContain(
      '## Available skills'
    );
  });

  it('tells a folder-less session it can still write', () => {
    const prompt = buildSystemPrompt({ mode: MODES.agent, workspaceRoot: undefined });
    expect(prompt).toContain('No workspace folder is open');
  });
});
