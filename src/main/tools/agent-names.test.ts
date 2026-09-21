import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';

// `homedir` cannot be spied on in ESM — the namespace is not configurable —
// so the module is mocked and the value comes from a hoisted cell the hooks
// below write. Everything else stays the real `node:os`.
const fakeHome = vi.hoisted(() => ({ dir: '' }));
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => fakeHome.dir };
});

import { loadAgentDefs } from '../agent/agent-defs';
import { newTaskTool } from './subagent-tools';

/**
 * A tool must not offer an agent that does not exist.
 *
 * The sibling of `retired-names.test.ts`, one level down: that one holds a
 * tool's prose against the tool registry, this one holds it against the agent
 * catalogue. Same failure, different list.
 *
 * `new_task`'s `subagent_type` described TWELVE built-ins — "general-purpose,
 * explore, plan, reviewer, architect, tester, implementer, debug,
 * investigator, ask, slow, story" — and `builtinAgents()` returns two. The
 * other ten are the personas that were retired as MODES; what survives of
 * them lives in `.vellum/agents/` definitions a user writes, which is the
 * sentence after, so the description contradicted itself in two clauses.
 *
 * It is not a dead end — `dispatch` answers `Unknown subagent_type "…".
 * Available: …` and names the real ones — but it costs a round trip every
 * time the model takes one of the ten, and the description is what invites
 * it: they are listed under "Built-in", which is a claim about the harness
 * rather than about the user's folder. It also costs definition tokens on
 * every request for names that can only fail.
 *
 * The home directory is redirected because `loadAgentDefs` reads
 * `~/.vellum/agents`: without that this asserts something about the machine
 * it runs on.
 */

let home = '';

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-agents-'));
  fakeHome.dir = home;
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fakeHome.dir = '';
});

/**
 * The names the `subagent_type` description offers as built-in.
 *
 * Each name may carry a parenthesised hint, and a hint may itself hold a
 * comma, so the split is on commas OUTSIDE the parentheses and the hint is
 * then dropped. A plain `split(',')` reads "explore (read-only survey, never
 * runs commands)" as two agents, one of them called "never runs commands)".
 */
function offeredBuiltins(): string[] {
  const schema = newTaskTool.definition.input_schema as {
    properties: Record<string, { description?: string }>;
  };
  const desc = schema.properties['subagent_type']?.description ?? '';
  const list = /Built-in:\s*([\s\S]*?)\.\s/.exec(desc);
  if (!list) throw new Error('the subagent_type description no longer lists built-ins');

  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list[1]!) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((n) => n.replace(/\([^)]*\)/g, '').trim()).filter(Boolean);
}

describe('new_task offers only agents that exist', () => {
  it('parsed the description', () => {
    // The guard on the guard: a regex that stopped matching would pass the
    // check below with an empty list.
    const offered = offeredBuiltins();
    expect(offered.length).toBeGreaterThan(1);
    expect(offered).toContain('general-purpose');
  });

  it('every built-in it names is one the catalogue returns', async () => {
    const defs = await loadAgentDefs(null);
    const real = new Set(defs.map((d) => d.name));
    const invented = offeredBuiltins().filter((n) => !real.has(n));
    expect(
      invented,
      `the model is told these are built-in and dispatch cannot resolve them:\n${invented.join('\n')}`
    ).toEqual([]);
  });

  it('and names every one that is', async () => {
    // The other direction: a built-in the description omits is a capability
    // the model is never told it has.
    const defs = await loadAgentDefs(null);
    const offered = new Set(offeredBuiltins());
    const unmentioned = defs.filter((d) => d.source === 'builtin' && !offered.has(d.name));
    expect(
      unmentioned.map((d) => d.name),
      'a built-in agent the description never offers'
    ).toEqual([]);
  });

  it('still points at the custom-agent directory', async () => {
    // The ten retired names went to `.vellum/agents/`, so the sentence that
    // says a custom name works is the part that must survive the cut.
    const schema = newTaskTool.definition.input_schema as {
      properties: Record<string, { description?: string }>;
    };
    expect(schema.properties['subagent_type']?.description).toContain('.vellum/agents/');
  });

  it('a name from .vellum/agents is resolvable, which is why it is offered', async () => {
    const dir = path.join(home, '.vellum', 'agents');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'reviewer.md'),
      '---\nname: reviewer\ndescription: reviews\n---\nBody.\n',
      'utf-8'
    );
    const defs = await loadAgentDefs(null);
    expect(defs.map((d) => d.name)).toContain('reviewer');
  });
});
