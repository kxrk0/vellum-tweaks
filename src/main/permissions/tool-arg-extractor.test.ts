import { describe, it, expect } from 'vitest';
import { extractFirstArg, shellRuleArgs, splitShellSegments } from './tool-arg-extractor';

describe('splitShellSegments — the commands a line will actually run', () => {
  it('splits on every operator that starts a new command', () => {
    expect(splitShellSegments('cd app && npm test')).toEqual(['cd app', 'npm test']);
    expect(splitShellSegments('a || b')).toEqual(['a', 'b']);
    expect(splitShellSegments('a ; b')).toEqual(['a', 'b']);
    expect(splitShellSegments('a | b')).toEqual(['a', 'b']);
    expect(splitShellSegments('a &')).toEqual(['a']);
    expect(splitShellSegments('a\nb')).toEqual(['a', 'b']);
  });

  it('does not invent a command out of an operator inside quotes', () => {
    // The naive split turns this into a command called `b"`.
    expect(splitShellSegments('echo "a && b"')).toEqual(['echo "a && b"']);
    expect(splitShellSegments("echo 'x | y'")).toEqual(["echo 'x | y'"]);
    expect(splitShellSegments('echo "she said \\"hi\\"; ls"')).toEqual([
      'echo "she said \\"hi\\"; ls"',
    ]);
  });

  it('treats substitution and subshell boundaries as separators — what is inside runs', () => {
    expect(splitShellSegments('echo $(npm publish)')).toEqual(['echo', 'npm publish']);
    expect(splitShellSegments('echo `id`')).toEqual(['echo', 'id']);
    expect(splitShellSegments('(cd x && make)')).toEqual(['cd x', 'make']);
  });

  it('drops empty segments rather than emitting blank keys', () => {
    expect(splitShellSegments('   ')).toEqual([]);
    expect(splitShellSegments('ls ;; ls')).toEqual(['ls', 'ls']);
  });
});

describe('shellRuleArgs — one rule key per command', () => {
  it('keys every command in the line, not just the first', () => {
    expect(shellRuleArgs('cd app && npm test')).toEqual(['cd:app', 'npm:test']);
    expect(shellRuleArgs('git status')).toEqual(['git:status']);
    expect(shellRuleArgs('npm')).toEqual(['npm']);
  });

  it('collapses runs of whitespace the way the old single-key form did', () => {
    expect(shellRuleArgs('npm  publish')).toEqual(['npm:publish']);
  });
});

describe('extractFirstArg', () => {
  it('still reports the leading command for a shell call', () => {
    expect(extractFirstArg('execute_command', { command: 'git status' })).toBe('git:status');
    expect(extractFirstArg('Bash', { command: 'cd app && npm test' })).toBe('cd:app');
    expect(extractFirstArg('execute_command', { command: '   ' })).toBeNull();
  });

  it('reads the path from file tools under either key, and the url from fetch tools', () => {
    expect(extractFirstArg('write_to_file', { path: 'src/a.ts' })).toBe('src/a.ts');
    expect(extractFirstArg('Edit', { file_path: 'src/b.ts' })).toBe('src/b.ts');
    expect(extractFirstArg('web_fetch_markdown', { url: 'https://x.test/' })).toBe('https://x.test/');
    expect(extractFirstArg('attempt_completion', { result: 'done' })).toBeNull();
  });
});
