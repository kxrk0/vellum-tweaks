import { describe, it, expect } from 'vitest';

import { canonicalToolName, suggestToolName } from './tool-aliases';

/** The sixteen the registry actually ships, as the suggester sees them. */
const KNOWN = [
  'read_file',
  'write_to_file',
  'replace_in_file',
  'list_files',
  'search_files',
  'search_code',
  'execute_command',
  'new_task',
  'run_skill',
  'web_search',
  'web_fetch_markdown',
  'take_screenshot',
  'update_plan',
  'sessions',
  'ask_followup_question',
  'attempt_completion',
];

describe('canonicalToolName', () => {
  it('resolves the names other harnesses use', () => {
    expect(canonicalToolName('Edit')).toBe('replace_in_file');
    expect(canonicalToolName('Bash')).toBe('execute_command');
    expect(canonicalToolName('TodoWrite')).toBe('update_plan');
  });

  it('resolves the near-miss a model invented mid-session', () => {
    // 2026-09-13: `write_file` after 60 successful `write_to_file` calls.
    expect(canonicalToolName('write_file')).toBe('write_to_file');
    expect(canonicalToolName('edit_file')).toBe('replace_in_file');
  });

  it('leaves a name it does not know alone', () => {
    expect(canonicalToolName('read_file')).toBe('read_file');
    expect(canonicalToolName('some_mcp__thing')).toBe('some_mcp__thing');
  });
});

describe('suggestToolName', () => {
  it('names the tool a made-up name meant', () => {
    expect(suggestToolName('write_file', KNOWN)).toBe('write_to_file');
    expect(suggestToolName('file_search', KNOWN)).toBe('search_files');
    expect(suggestToolName('list_file', KNOWN)).toBe('list_files');
  });

  it('stays quiet when the words only half agree', () => {
    // `runCommand` shares one word with `execute_command` and none with
    // anything else — real to a reader, a coin flip to a word count. A wrong
    // suggestion costs the same turn the missing one would have.
    expect(suggestToolName('runCommand', KNOWN)).toBeNull();
  });

  it('reads camelCase as the words it is made of', () => {
    expect(suggestToolName('readFile', KNOWN)).toBe('read_file');
  });

  it('says nothing rather than guessing at a name with no overlap', () => {
    expect(suggestToolName('frobnicate', KNOWN)).toBeNull();
    expect(suggestToolName('', KNOWN)).toBeNull();
  });
});
