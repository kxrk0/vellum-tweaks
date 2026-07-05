import { describe, it, expect } from 'vitest';
import { getTool, allTools, toolsForMode } from './registry';
import { MODES, listModes } from '../agent/modes';

// Helper: collect tool names from a filtered list
const names = (tools: ReturnType<typeof allTools>) => tools.map((t) => t.definition.name);

describe('allTools', () => {
  it('returns at least 30 static tools without an mcpManager', () => {
    expect(allTools(undefined).length).toBeGreaterThanOrEqual(30);
  });

  it('every tool has a non-empty name and capability', () => {
    for (const tool of allTools(undefined)) {
      expect(tool.definition.name.length).toBeGreaterThan(0);
      expect(tool.capability.length).toBeGreaterThan(0);
    }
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
