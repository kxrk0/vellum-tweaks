// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, beforeEach } from 'vitest';
import { summarizeRun } from './run-summary';
import { t, useLocaleStore } from '@/i18n';
import type { ToolCallView } from '@/stores/chat';

/**
 * The sentence a folded run shows is the whole summary, so it has to count
 * what it says it counts. "Read 6 files" for six passes over one file is not a
 * summary, it is a miscount.
 */

const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  over: Partial<ToolCallView> = {}
): ToolCallView =>
  ({ id, name, partialJson: '', status: 'done', finalInput: input, ...over }) as ToolCallView;

const reads = (paths: string[]) =>
  paths.map((p, i) => call(`r${i}`, 'read_file', { path: p }));

const fail = (id: string, name: string, input: Record<string, unknown>) =>
  call(id, name, input, { status: 'error', isError: true, result: 'Command exited with code 1.' });

beforeEach(() => {
  useLocaleStore.setState({ locale: 'en' });
});

describe('summarizeRun', () => {
  it('says what a known skill tool DID, not its identifier', () => {
    expect(summarizeRun([call('a', 'design_audit'), call('b', 'design_contrast')], t)).toBe(
      'Audited the design, measured contrast'
    );
  });

  it('names an unclassified tool instead of calling it "other"', () => {
    expect(summarizeRun([call('a', 'mcp__weather__forecast')], t)).toBe(
      'Called mcp__weather__forecast'
    );
  });

  it('names two unclassified tools, and counts past that', () => {
    expect(summarizeRun([call('a', 'alpha_tool'), call('b', 'beta_tool')], t)).toBe(
      'Called alpha_tool, beta_tool'
    );
    expect(
      summarizeRun([call('a', 'one_tool'), call('b', 'two_tool'), call('c', 'three_tool')], t)
    ).toBe('3 other calls');
  });

  it('says nothing happened rather than an empty sentence', () => {
    expect(summarizeRun([], t)).toBe('Thought it through');
  });

  it('counts files, not passes, when the same file is read again', () => {
    expect(summarizeRun(reads(['a.ts', 'a.ts', 'a.ts', 'a.ts', 'a.ts', 'a.ts']), t)).toBe(
      'Read 1 file'
    );
  });

  it('counts the files that were actually opened', () => {
    expect(summarizeRun(reads(['a.ts', 'b.ts', 'a.ts']), t)).toBe('Read 2 files');
  });

  it('counts a read with no target on its own — it cannot be the same as anything', () => {
    expect(summarizeRun([...reads(['a.ts', 'a.ts']), call('n', 'read_file', {})], t)).toBe(
      'Read 2 files'
    );
  });

  it('names one file an edit touched, and how many attempts failed', () => {
    const edits = [0, 1, 2].map((i) => fail(`e${i}`, 'replace_in_file', { path: 'src/card.css' }));
    expect(summarizeRun(edits, t)).toBe('Edited card.css (3 failed)');
  });

  it('counts a command every time it ran — that is what a command is', () => {
    const cmds = [
      call('c0', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
      call('c1', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
    ];
    expect(summarizeRun(cmds, t)).toBe('Ran 2 commands');
  });

  it('orders the verbs by what the reader cares about and joins them into one line', () => {
    const tools = [
      ...reads(['a.ts', 'b.ts']),
      fail('e0', 'replace_in_file', { path: 'src/card.css' }),
      call('c0', 'execute_command', { command: 'npm test' }, { result: 'ok' }),
    ];
    expect(summarizeRun(tools, t)).toBe('Ran 1 command, read 2 files, edited card.css (1 failed)');
  });
});
