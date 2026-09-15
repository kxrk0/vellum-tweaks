import { describe, it, expect } from 'vitest';
import { buildSystemPrompt } from '../agent/prompts/system';
import { MODES } from '../agent/modes';
import { buildMap, renderMapForPrompt, MAP_TOKEN_BUDGET } from './survey';
import type { DependencyGraph } from '../dependency-graph/parser';

/**
 * The map is the one brain section that rides in the cacheable half of every
 * request, so its size is a per-request bill and not a one-off. This is the
 * same kind of guard `size.test.ts` puts on the tool definitions: the number
 * shows up in a diff rather than only in a token count nobody reads.
 */

function hugeGraph(): DependencyGraph {
  return {
    nodes: Array.from({ length: 2000 }, (_, i) => ({
      id: `src/area${i % 200}/sub/file${i}.ts`,
      size: 1000,
      language: 'ts',
      exports: ['AVeryLongExportedSymbolNameIndeed', 'AnotherLongOne', 'AndYetAThird'],
    })),
    edges: [],
    workspaceRoot: '/repo',
    builtAt: 0,
  };
}

const args = {
  mode: MODES.agent!,
  workspaceRoot: '/repo',
};

describe('project map in the system prompt', () => {
  it('never costs more than its budget, however large the repository', () => {
    const rendered = renderMapForPrompt(
      buildMap({ graph: hugeGraph(), churn: new Map(), scripts: {}, packageManager: 'npm', now: 0 })
    );
    expect(Math.ceil(rendered.length / 4)).toBeLessThanOrEqual(MAP_TOKEN_BUDGET);
  });

  it('adds nothing to the prompt when no brain has been built', () => {
    const without = buildSystemPrompt(args);
    const withEmpty = buildSystemPrompt({ ...args, brainMap: '' });
    expect(withEmpty).toBe(without);
    expect(without).not.toContain('Project map');
  });

  it('names the file it came from and steers toward search, not browsing', () => {
    const prompt = buildSystemPrompt({ ...args, brainMap: '- src/main/agent — 14 files · entry agent.ts' });
    expect(prompt).toContain('.vellum/brain/map.md');
    expect(prompt).toContain('src/main/agent — 14 files');
    // The first version of this line invited the model into `.vellum/brain/`.
    // Measured: the brain condition spent 49% more input tokens than no brain
    // at all, and the directory is no longer in the walk that feeds search —
    // so the invitation would now be false as well as expensive.
    expect(prompt).not.toContain('searchable like any other workspace file');
    expect(prompt).toContain('not a substitute for one');
  });

  it('costs the prompt no more than the budget plus its own framing', () => {
    const rendered = renderMapForPrompt(
      buildMap({ graph: hugeGraph(), churn: new Map(), scripts: {}, packageManager: 'npm', now: 0 })
    );
    const delta = buildSystemPrompt({ ...args, brainMap: rendered }).length - buildSystemPrompt(args).length;
    // The section's own heading and closing sentence are ~90 tokens of framing.
    expect(Math.ceil(delta / 4)).toBeLessThanOrEqual(MAP_TOKEN_BUDGET + 120);
  });
});
