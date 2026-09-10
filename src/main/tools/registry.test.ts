import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTool, allTools, toolsForMode } from './registry';
import { MODES, listModes } from '../agent/modes';

// Helper: collect tool names from a filtered list
const names = (tools: ReturnType<typeof allTools>) => tools.map((t) => t.definition.name);

describe('allTools', () => {
  // The registry is capped on purpose: past roughly twenty definitions a model
  // starts picking a plausible wrong tool or inventing a name. Comparable
  // agents ship 12-15. If this number climbs, the cost lands on every other
  // tool in the list — so growing it is a decision, not a side effect.
  const CEILING = 20;

  it(`stays under ${CEILING} static tools`, () => {
    const count = allTools(undefined).length;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(CEILING);
  });

  it('every tool has a non-empty name and capability', () => {
    for (const tool of allTools(undefined)) {
      expect(tool.definition.name.length).toBeGreaterThan(0);
      expect(tool.capability.length).toBeGreaterThan(0);
    }
  });

  it('registers each name exactly once', () => {
    const all = names(allTools(undefined));
    expect(new Set(all).size).toBe(all.length);
  });

  it('has no shell wrapper tools — those go through execute_command', () => {
    // `git diff`, `npm test`, `gh pr list`, `npx tsc` are one shell call away,
    // and the model drives a shell better than sixteen bespoke wrappers it has
    // to learn from their descriptions.
    const wrappers = names(allTools(undefined)).filter((n) =>
      /^(git|gh|npm|format)_|^run_(tsc|eslint|npm_script)$/.test(n)
    );
    expect(wrappers).toEqual([]);
  });

  it('every tool has a mark of its own in the transcript', () => {
    // The icon map lives in the renderer and the registry lives here, so the
    // two are hand-mirrored — and a name missing from the map does not fail
    // loudly, it silently wears the read_file glyph. `web_search` did exactly
    // that: a row saying "Searched the web" sat next to a file read wearing the
    // same mark (user screenshot 2026-09-10). This is the guard that was
    // missing.
    const source = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/components/ToolCallCard.tsx'),
      'utf8'
    );
    const map = /export const TOOL_ICONS[^{]*\{([\s\S]*?)\n\};/.exec(source)?.[1] ?? '';
    expect(map.length, 'TOOL_ICONS not found in ToolCallCard.tsx').toBeGreaterThan(0);
    const keyed = new Set(
      Array.from(map.matchAll(/^\s*([a-z0-9_]+):/gm), (m) => m[1]!)
    );
    const missing = names(allTools(undefined)).filter((n) => !keyed.has(n));
    expect(missing).toEqual([]);
  });
});

describe('getTool', () => {
  it('returns a known tool by name', () => {
    const tool = getTool('execute_command');
    expect(tool).toBeDefined();
    expect(tool!.definition.name).toBe('execute_command');
  });

  it('returns undefined for an unknown name', () => {
    expect(getTool('does_not_exist')).toBeUndefined();
  });

  it('returns undefined for a non-existent name even with no mcpManager', () => {
    expect(getTool('totally_fake_tool', undefined)).toBeUndefined();
  });
});

describe('toolsForMode — universal invariant', () => {
  it('every mode includes ask_followup_question and attempt_completion (interact tools bypass filtering)', () => {
    for (const mode of Object.values(MODES)) {
      const toolNames = names(toolsForMode(mode, undefined));
      expect(toolNames, `${mode.id} should include ask_followup_question`).toContain(
        'ask_followup_question'
      );
      expect(toolNames, `${mode.id} should include attempt_completion`).toContain(
        'attempt_completion'
      );
    }
  });
});

describe('toolsForMode — ask mode', () => {
  const mode = MODES.ask; // allowed: ['read', 'mcp-read']

  it('includes read tools', () => {
    const toolNames = names(toolsForMode(mode, undefined));
    expect(toolNames).toContain('read_file');
    expect(toolNames).toContain('list_files');
  });

  it('excludes write tools', () => {
    const toolNames = names(toolsForMode(mode, undefined));
    expect(toolNames).not.toContain('write_to_file');
    expect(toolNames).not.toContain('replace_in_file');
  });

  it('excludes execute tools', () => {
    const toolNames = names(toolsForMode(mode, undefined));
    expect(toolNames).not.toContain('execute_command');
  });

  it('excludes subagent tool', () => {
    const toolNames = names(toolsForMode(mode, undefined));
    expect(toolNames).not.toContain('new_task');
  });
});

describe('toolsForMode — agent mode', () => {
  const mode = MODES.agent; // allowed: ['read', 'write', 'execute', 'mcp-all', 'subagent']

  it('includes execute_command', () => {
    expect(names(toolsForMode(mode, undefined))).toContain('execute_command');
  });

  it('includes write_to_file', () => {
    expect(names(toolsForMode(mode, undefined))).toContain('write_to_file');
  });

  it('includes new_task (subagent)', () => {
    expect(names(toolsForMode(mode, undefined))).toContain('new_task');
  });

  it('includes read_file', () => {
    expect(names(toolsForMode(mode, undefined))).toContain('read_file');
  });
});

describe('toolsForMode — debug mode', () => {
  const mode = MODES.debug; // allowed: ['read', 'log-only', 'execute', 'mcp-all']

  it('includes write_to_file because log-only implies write capability', () => {
    // modeAllowsCapability: capability==='write' && mode.allowed.includes('log-only') => true
    expect(names(toolsForMode(mode, undefined))).toContain('write_to_file');
  });

  it('includes execute_command', () => {
    expect(names(toolsForMode(mode, undefined))).toContain('execute_command');
  });

  it('excludes new_task (subagent not in allowed)', () => {
    expect(names(toolsForMode(mode, undefined))).not.toContain('new_task');
  });
});

describe('toolsForMode — tester mode', () => {
  const mode = MODES.tester; // allowed: ['read', 'write', 'execute', 'mcp-all']

  it('includes write and execute tools', () => {
    const toolNames = names(toolsForMode(mode, undefined));
    expect(toolNames).toContain('write_to_file');
    expect(toolNames).toContain('execute_command');
    expect(toolNames).toContain('read_file');
  });

  it('excludes new_task (no subagent capability)', () => {
    expect(names(toolsForMode(mode, undefined))).not.toContain('new_task');
  });
});

describe('toolsForMode — MCP read/all bucket filtering', () => {
  // Fake MCP manager exposing one read-ish tool and one mutating tool.
  const mcp = {
    listTools: () => [
      { serverName: 'gh', toolName: 'get_issue', description: '', inputSchema: { type: 'object', properties: {} } },
      { serverName: 'gh', toolName: 'create_issue', description: '', inputSchema: { type: 'object', properties: {} } },
    ],
  } as unknown as Parameters<typeof toolsForMode>[1];

  it('read-only mode (mcp-read) sees read MCP tools but not mutating ones', () => {
    const toolNames = names(toolsForMode(MODES.ask, mcp)); // allowed: ['read','mcp-read']
    expect(toolNames).toContain('mcp.gh.get_issue');
    expect(toolNames).not.toContain('mcp.gh.create_issue');
  });

  it('full mode (mcp-all) sees BOTH read and mutating MCP tools (mcp-all ⊇ mcp-read)', () => {
    const toolNames = names(toolsForMode(MODES.agent, mcp)); // allowed includes 'mcp-all'
    expect(toolNames).toContain('mcp.gh.get_issue');
    expect(toolNames).toContain('mcp.gh.create_issue');
  });

  it('reviewer mode (read-only persona) still gets read MCP tools (was previously zero)', () => {
    const toolNames = names(toolsForMode(MODES.reviewer, mcp));
    expect(toolNames).toContain('mcp.gh.get_issue');
    expect(toolNames).not.toContain('mcp.gh.create_issue');
  });
});

describe('listModes', () => {
  it('returns exactly 13 modes', () => {
    expect(listModes()).toHaveLength(13);
  });

  it('returns modes in the documented display order', () => {
    const ids = listModes().map((m) => m.id);
    expect(ids).toEqual([
      'agent',
      'design',
      'plan',
      'debug',
      'multitask',
      'ask',
      'architect',
      'reviewer',
      'tester',
      'investigator',
      'implementer',
      'slow',
      'story'
    ]);
  });
});
