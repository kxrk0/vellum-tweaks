import { describe, it, expect } from 'vitest';
import { selectToolsForBudget, CORE_TOOL_ORDER } from './tool-budget';
import type { Tool } from './types';

function tool(name: string): Tool {
  return {
    capability: 'read',
    destructive: false,
    definition: { name, description: name, input_schema: { type: 'object', properties: {} } },
    execute: async () => ({ content: '' })
  };
}

const ALL = [
  ...CORE_TOOL_ORDER.map(tool),
  ...['web_search', 'npm_install', 'coverage_report', 'browser_click'].map(tool)
];

describe('selectToolsForBudget', () => {
  it('passes everything through when the budget is not binding', () => {
    expect(selectToolsForBudget(ALL, Number.POSITIVE_INFINITY).tools).toHaveLength(ALL.length);
    expect(selectToolsForBudget(ALL, 999).withheld).toEqual([]);
  });

  it('keeps the terminal tools first — a turn must be able to end', () => {
    const { tools } = selectToolsForBudget(ALL, 4);
    const names = tools.map((t) => t.definition.name);
    expect(names).toContain('attempt_completion');
    expect(names).toContain('ask_followup_question');
    expect(tools).toHaveLength(4);
  });

  it('reports what it withheld so the prompt can name it', () => {
    const { withheld } = selectToolsForBudget(ALL, 6);
    expect(withheld).toContain('web_search');
    expect(withheld).not.toContain('attempt_completion');
  });

  it('lets a requested tool outrank the core list', () => {
    const { tools, withheld } = selectToolsForBudget(ALL, 3, new Set(['web_search']));
    expect(tools.map((t) => t.definition.name)).toContain('web_search');
    expect(withheld).not.toContain('web_search');
    expect(tools).toHaveLength(3);
  });

  it('fills leftover slots from the mode order so specialist tools still surface', () => {
    const short = [tool('attempt_completion'), tool('design_only_tool')];
    const { tools } = selectToolsForBudget(short, 2);
    expect(tools.map((t) => t.definition.name)).toEqual(['attempt_completion', 'design_only_tool']);
  });
});
