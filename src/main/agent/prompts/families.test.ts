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

  it('lets every tier batch independent reads, and throttles only state changes', () => {
    // Telling a capable model to take one step at a time stops it batching
    // reads it could have done at once. The weak tier still acts one step at
    // a time — but reading three files in three separate turns spends a full
    // prompt evaluation on each, which is the cost this avoids.
    expect(text('generic')).toContain('Batch independent READS');
    expect(text('generic')).toContain('goes alone');
    expect(text('generic')).not.toContain('One tool call per message');
    expect(text('anthropic')).toContain('Batch independent tool calls');
    expect(text('openai')).not.toContain('One tool call per message');
  });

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
