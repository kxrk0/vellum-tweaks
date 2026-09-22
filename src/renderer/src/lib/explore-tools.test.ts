// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, expect, it } from 'vitest';
import { isExploreTool, runClass, RUN_CLASS_ORDER } from './explore-tools';

/**
 * Which calls render bodyless inside a run, and which verb a run's header
 * counts them under. The explore set had drifted once: `search_code` shipped
 * in the registry and was never added here, so the semantic search the agent
 * was finally told to prefer rendered as a standalone card between folded
 * reads.
 */
describe('explore membership', () => {
  it('covers every read-only tool in the current registry', () => {
    for (const name of [
      'read_file', 'list_files', 'search_files', 'search_code',
      'run_skill', 'web_search', 'web_fetch_markdown',
    ]) {
      expect(isExploreTool(name), name).toBe(true);
    }
  });

  it('leaves anything that changes the world out', () => {
    // These carry a diff or a command's output — the reader needs to see them,
    // not a count of them.
    for (const name of [
      'write_to_file', 'replace_in_file', 'execute_command',
      'new_task', 'attempt_completion', 'ask_followup_question',
      'take_screenshot', 'browser_navigate', 'browser_screenshot',
    ]) {
      expect(isExploreTool(name), name).toBe(false);
    }
  });

  it('still covers retired tool names so old transcripts replay unchanged', () => {
    for (const name of ['semantic_search', 'get_outline', 'find_references']) {
      expect(isExploreTool(name), name).toBe(true);
    }
  });
});

describe('runClass', () => {
  it('places every current tool under the verb its header will count', () => {
    expect(runClass('execute_command')).toBe('command');
    expect(runClass('read_file')).toBe('read');
    expect(runClass('web_fetch_markdown')).toBe('read');
    expect(runClass('search_files')).toBe('search');
    expect(runClass('search_code')).toBe('search');
    expect(runClass('web_search')).toBe('search');
    expect(runClass('list_files')).toBe('list');
    expect(runClass('write_to_file')).toBe('create');
    expect(runClass('replace_in_file')).toBe('edit');
    expect(runClass('take_screenshot')).toBe('shot');
    expect(runClass('browser_screenshot')).toBe('shot');
    expect(runClass('new_task')).toBe('agent');
  });

  it('counts a retired lookup as a read and an MCP call as other', () => {
    expect(runClass('go_to_definition')).toBe('read');
    expect(runClass('run_skill')).toBe('read');
    expect(runClass('mcp.server.tool')).toBe('other');
  });

  it('orders the verbs the way the header prints them — the plan first, since it frames the rest', () => {
    expect(RUN_CLASS_ORDER[0]).toBe('plan');
    expect(RUN_CLASS_ORDER[1]).toBe('command');
    expect(runClass('update_plan')).toBe('plan');
    expect(RUN_CLASS_ORDER[RUN_CLASS_ORDER.length - 1]).toBe('other');
    expect(new Set(RUN_CLASS_ORDER).size).toBe(RUN_CLASS_ORDER.length);
  });
});
