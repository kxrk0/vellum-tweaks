import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { buildSystemPrompt } from './system';
import { MODES } from '../modes';

/**
 * No agent description ever reached the model.
 *
 * `loadAgentDefs` is called by `SubagentManager` at dispatch, by
 * `ipc/agents.ts` for the Settings tab and by the CLI bridge — and never by
 * the prompt builder. `system.ts` lists installed SKILLS with their
 * descriptions, and said nothing about agents, so a user's own
 * `.vellum/agents/reviewer.md` — a loader, an IPC namespace, a Settings tab
 * and a frontmatter parser behind it — was unreachable unless they typed its
 * name into the prompt themselves. `new_task`'s schema points at the
 * directory ("Or a custom agent name from `.vellum/agents/`") without saying
 * what is in it, which is a directory the model has no reason to go and list.
 *
 * It belongs in the CACHEABLE half for the same reason skills do: the set
 * changes when a user edits the folder, not per turn. It is loaded once and
 * re-read only when the workspace root moves, which already changes the
 * prefix on its own.
 *
 * The caller gates it, not this function: a list of agents is a lie in a mode
 * that carries no `new_task`, which is the failure the twelve invented
 * built-in names were. `agent.ts` passes the list only when the effective
 * tools hold that tool, and the source gate below is what holds it there.
 */

const base = { mode: MODES.agent, workspaceRoot: '/repo', family: 'anthropic' as const };

describe('the agent catalogue reaches the model', () => {
  it('names each agent with what it is for', () => {
    const prompt = buildSystemPrompt({
      ...base,
      agents: [
        { name: 'explore', description: 'Read-only codebase survey.' },
        { name: 'general-purpose', description: 'Full tool access.' },
      ],
    });
    expect(prompt).toContain('## Available agents');
    expect(prompt).toContain('`explore` — Read-only codebase survey.');
    expect(prompt).toContain('`general-purpose` — Full tool access.');
  });

  it('names the tool that dispatches one, inside the section', () => {
    // A list alone reads as "these exist". The skills block states its verb
    // for the same reason. Scoped to the SECTION: `new_task` appears
    // elsewhere in the prompt, so a bare `toContain` passes on a block that
    // never names it — which it did, until the mutation sweep said so.
    const prompt = buildSystemPrompt({
      ...base,
      agents: [{ name: 'explore', description: 'Survey.' }],
    });
    const at = prompt.indexOf('## Available agents');
    expect(at, 'no agents section').toBeGreaterThan(-1);
    const section = prompt.slice(at, prompt.indexOf('\n## ', at + 1) + 1 || undefined);
    expect(section, 'the section never says how to dispatch one').toContain('new_task');
    expect(section, 'the section never says the child starts empty').toMatch(
      /shares no history|own context/
    );
  });

  it("marks a project's own agent as the project's", () => {
    // A built-in is this app's; one from `.vellum/agents/` is the user's
    // considered instruction for this repository, and the model should weigh
    // it as such rather than as another catalogue entry.
    const prompt = buildSystemPrompt({
      ...base,
      agents: [
        { name: 'explore', description: 'Survey.' },
        { name: 'reviewer', description: 'Reviews a diff.', source: 'project' },
      ],
    });
    expect(prompt).toMatch(/`reviewer` — Reviews a diff\..*this project/);
    // A built-in carries NO origin at all. Asserting only that it is not
    // marked "this project" passed a mutant that gave every agent an origin
    // and landed the built-in on the OTHER label.
    const line = prompt.split('\n').find((l) => l.startsWith('- `explore`'));
    expect(line, 'the built-in lost its row').toBeDefined();
    expect(line, 'a built-in was given an origin it does not have').toBe(
      '- `explore` — Survey.'
    );
  });

  it('omits the section when there is nothing to dispatch', () => {
    expect(buildSystemPrompt({ ...base, agents: [] })).not.toContain('## Available agents');
    expect(buildSystemPrompt({ ...base })).not.toContain('## Available agents');
  });

  it('is byte-identical across turns, which is why it may sit here', () => {
    const agents = [{ name: 'explore', description: 'Survey.' }];
    expect(buildSystemPrompt({ ...base, agents })).toBe(
      buildSystemPrompt({ ...base, agents: [...agents] })
    );
  });
});

/**
 * The wiring, which the pure builder says nothing about.
 */
describe('agent.ts loads the catalogue and gates it on the tool', () => {
  const agent = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'agent', 'agent.ts'), 'utf-8')
  ).split('\r\n').join('\n');

  it('loads the definitions', () => {
    expect(agent, 'agent.ts never calls loadAgentDefs').toContain('loadAgentDefs(');
  });

  it('passes them to the cacheable half', () => {
    const call = /buildSystemPrompt\(\{[\s\S]*?\n {4}\}\);/.exec(agent);
    expect(call, 'buildSystemPrompt is no longer called with a literal').not.toBeNull();
    expect(call![0], 'the catalogue never reaches the prompt').toMatch(/agents:/);
  });

  it('only when the turn actually carries new_task', () => {
    // Listing an agent the model cannot dispatch is the same lie as naming a
    // built-in that does not exist, which is what this pass came out of.
    // Three facts rather than one shape: the gate exists, it is the one
    // passed to the prompt, and it is decided by that tool's own name.
    const decl = /const canDispatch = ([^\n;]*)/.exec(agent);
    expect(decl, 'nothing decides whether this turn can dispatch').not.toBeNull();
    expect(decl![1], 'the gate is not decided by the tool being present').toContain(
      "'new_task'"
    );

    const arg = /agents:\s*([^\n]*)/.exec(agent);
    expect(arg, 'no agents argument found').not.toBeNull();
    expect(arg![1], 'the agents argument ignores the gate').toContain('canDispatch');
  });

  it('falls back to the name when a definition carries no description', () => {
    // `loadDir` defaults a missing `description:` to an empty string, so
    // without the fallback a user's bare `.vellum/agents/x.md` renders as
    // "- `x` — " and tells the model nothing about when to pick it.
    const map = /defs\.map\(\(d\) => \(\{([\s\S]*?)\}\)\)/.exec(agent);
    expect(map, 'the catalogue mapping is no longer a literal this can read').not.toBeNull();
    expect(map![1], 'a description-less agent renders as an empty sentence').toMatch(
      /description:\s*d\.description\s*\|\|\s*d\.name/
    );
  });

  it('re-reads the catalogue when the workspace moves', () => {
    // The cache is what keeps the prefix byte-stable, and a workspace switch
    // rebinds the root WITHOUT rebuilding the agent — so a cache keyed on
    // "have I loaded yet" would serve the previous project's agents for the
    // rest of the session. Keying it on the root is the whole mechanism.
    const cond = /if \(canDispatch && ([^)]*)\)/.exec(agent);
    expect(cond, 'the load is no longer guarded by a condition this can read').not.toBeNull();
    expect(cond![1], 'the cache does not notice a workspace change').toMatch(
      /agentDefsRoot\s*!==\s*workspaceRoot/
    );
  });
});
