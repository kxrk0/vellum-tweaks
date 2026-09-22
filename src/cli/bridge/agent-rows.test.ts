import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { formatAgentRows, customAgentHint } from './agent-rows';
import type { AgentRow } from './agent-rows';

/**
 * `/agents-list` got three things wrong at once.
 *
 * It printed `${name} ${mode} tools: ${tools.length}` for everything
 * `loadAgentDefs` returned, under a command described as "List custom agent
 * definitions (.vellum/agents/*.md + global)".
 *
 * 1. The built-ins are always in that list — `loadAgentDefs` returns
 *    `[...builtinAgents(), ...user, ...project]` — so a machine with no
 *    custom agents saw `general-purpose` and `explore` and nothing said they
 *    were not the user's. The `(no custom agents …)` branch was gated on the
 *    whole list being empty, which only the catch could produce, so the hint
 *    that tells a user where the directory IS could never fire.
 * 2. `tools: 0` states the opposite of the truth. `narrowToolsForAgent`
 *    opens `if (allowlist.length === 0) return [...tools]`, so an empty
 *    `tools:` is every tool the mode permits — and that is exactly what
 *    `general-purpose` declares.
 * 3. No description. The bridge's hand-written return type was
 *    `{name, mode, tools}`, so the field that says what an agent is FOR could
 *    not reach the command even if it had wanted to print it. The same gap
 *    the system prompt had until this pass.
 */

const builtin: AgentRow = {
  name: 'general-purpose',
  description: 'Full tool access.',
  mode: 'agent',
  tools: [],
  source: 'builtin',
};

const project: AgentRow = {
  name: 'reviewer',
  description: 'Reviews a diff.',
  mode: 'ask',
  tools: ['read_file', 'search_files'],
  source: 'project',
};

describe('formatAgentRows', () => {
  it('says "all tools" for an empty allowlist, not zero', () => {
    const [row] = formatAgentRows([builtin]);
    expect(row).toContain('all tools');
    expect(row, 'an empty allowlist still reads as none').not.toMatch(/\b0 tools\b/);
  });

  it('counts a real allowlist', () => {
    expect(formatAgentRows([project])[0]).toContain('2 tools');
  });

  it('prints what the agent is for', () => {
    expect(formatAgentRows([project])[0]).toContain('Reviews a diff.');
  });

  it('marks whose an agent is, and leaves a built-in unmarked', () => {
    const [b, p] = formatAgentRows([builtin, project]);
    expect(p).toContain('(this project)');
    expect(b, 'a built-in was labelled as somebody’s own').not.toMatch(/\(.*\)/);
  });

  it('marks a user-level agent as the user’s', () => {
    expect(formatAgentRows([{ ...project, source: 'user' }])[0]).toContain('(yours)');
  });

  it('survives a definition with no description', () => {
    // `loadDir` defaults a missing `description:` to an empty string.
    const [row] = formatAgentRows([{ ...project, description: '' }]);
    expect(row).toContain('reviewer');
    expect(row, 'an empty description leaves a dangling dash').not.toMatch(/—\s*$/);
  });
});

describe('customAgentHint', () => {
  it('fires when only built-ins are present, which is the ordinary case', () => {
    expect(customAgentHint([builtin])).toContain('.vellum/agents/');
  });

  it('fires on an empty list too', () => {
    expect(customAgentHint([])).toContain('.vellum/agents/');
  });

  it('goes quiet once the user has written one', () => {
    expect(customAgentHint([builtin, project])).toBeNull();
    expect(customAgentHint([builtin, { ...project, source: 'user' }])).toBeNull();
  });
});

/**
 * The wiring: the command must use this, and the bridge must be able to
 * supply what it needs.
 */
describe('the command and the bridge carry it', () => {
  const read = (...p: string[]): string =>
    stripComments(readFileSync(join(process.cwd(), ...p), 'utf-8')).split('\r\n').join('\n');

  it('the command formats through this module', () => {
    const cmds = read('src', 'cli', 'bridge', 'cli-slash-commands.ts');
    expect(cmds, 'the command still formats its own rows').toContain('formatAgentRows(');
    expect(cmds, 'the hint is no longer reachable').toContain('customAgentHint(');
    expect(cmds, 'the old tools count survived').not.toContain('tools: ${d.tools.length}');
  });

  it('the bridge promises the fields the rows need', () => {
    // A `*Like` may narrow, and this one narrowed away the two fields that
    // matter. TypeScript cannot see it: the bridge reaches main through
    // `await import(urlForSrc(...))` and casts.
    const bridge = read('src', 'cli', 'bridge', 'agent-bridge.ts');
    // `AgentRow[]` or `ListOutcome<AgentRow>` — the wrapper says whether the
    // list was READ, which is a different question from what a row carries.
    // What this gate is about is the ELEMENT: a named type, never an inline
    // shape, because an inline one is what dropped the two fields last time.
    const decl =
      /listCustomAgents\(\): Promise<(?:ListOutcome<([A-Za-z0-9_]+)>|([A-Za-z0-9_]+)\[\])>/.exec(
        bridge
      );
    expect(
      decl,
      'listCustomAgents no longer returns a NAMED element type — an inline shape is what dropped the two fields last time'
    ).not.toBeNull();

    // One hop, so the gate holds the property rather than the spelling: the
    // named type must actually carry both fields.
    const rows = read('src', 'cli', 'bridge', 'agent-rows.ts');
    const iface = new RegExp(`export interface ${decl![1]!} \\{([\\s\\S]*?)\\n\\}`).exec(rows);
    expect(iface, `${decl![1]!} is not declared in agent-rows.ts`).not.toBeNull();
    expect(iface![1], 'the bridge cannot carry a description').toMatch(/\bdescription\??:/);
    expect(iface![1], 'the bridge cannot say whose an agent is').toMatch(/\bsource\??:/);

    // And the cast that fills it must agree, since TypeScript cannot: the
    // module arrives through `import(urlForSrc(...))`.
    expect(bridge, 'the runtime cast narrowed the shape again').toMatch(
      /loadAgentDefs as[\s\S]{0,120}Promise<AgentRow\[\]>/
    );
  });
});
