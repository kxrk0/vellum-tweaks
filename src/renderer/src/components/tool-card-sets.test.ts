import { describe, it, expect } from 'vitest';
import {
  TRIVIAL_CONFIRM_TOOLS,
  COLLAPSIBLE_TOOLS,
  COPYABLE_TOOLS
} from './ToolCallCard';

/**
 * The three sets drive one decision each on a tool card — whether the result
 * gets a disclosure, whether long output folds, and whether the copy button
 * appears. They are hand-maintained lists, so the invariants between them are
 * what keeps a new entry from silently breaking a card.
 */
describe('tool-card disclosure sets', () => {
  it('never marks a tool as both a one-line confirm and a foldable report', () => {
    const both = [...COLLAPSIBLE_TOOLS].filter((t) => TRIVIAL_CONFIRM_TOOLS.has(t));
    expect(both).toEqual([]);
  });

  it('keeps every foldable tool copyable — showCopy reads the two sets together', () => {
    // showCopy = COPYABLE.has(tool) || !COLLAPSIBLE.has(tool); a tool added to
    // COLLAPSIBLE alone would lose its copy button.
    const uncopyable = [...COLLAPSIBLE_TOOLS].filter((t) => !COPYABLE_TOOLS.has(t));
    expect(uncopyable).toEqual([]);
  });

  it('folds the report-style tools whose raw output used to print unbounded', () => {
    for (const tool of ['analyze_project', 'coverage_report', 'query_dependency_graph', 'get_outline']) {
      expect(COLLAPSIBLE_TOOLS.has(tool)).toBe(true);
    }
  });

  it('keeps confirmation-style tools disclosure-free', () => {
    for (const tool of ['git_commit', 'browser_click', 'format_file', 'abort_subagent']) {
      expect(TRIVIAL_CONFIRM_TOOLS.has(tool)).toBe(true);
    }
  });
});
