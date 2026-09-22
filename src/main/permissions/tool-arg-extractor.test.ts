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

/**
 * A denied command that is not the first token of its segment.
 *
 * `decideForTool` judges a shell call on EVERY command in the line — deny if
 * any is denied, allow only when all are — and `shellRuleArgs` is what turns
 * the line into that list. It took `tokens[0]` as the command, so two ordinary
 * shapes hid one:
 *
 *   FOO=1 rm -rf /tmp/x     → `FOO=1:rm`, and a deny on `rm` does not match
 *   { rm -rf /tmp/x; }      → `{:rm`, likewise
 *
 * The parenthesised form `(rm -rf x)` already worked, because `(` and `)` are
 * separators in `splitShellSegments`. `{` deliberately is NOT one: `find .
 * -exec rm {} \;` is an ordinary command, and splitting on braces would make
 * noise keys out of it. The brace GROUP is handled where the command is
 * chosen instead, beside the environment prefix, because both are the same
 * fact — the command is not the first token.
 *
 * Both changes can only TIGHTEN: they add a command to the list the engine
 * judges, which can turn an allow-all into a deny and can never do the
 * reverse.
 *
 * What this deliberately does NOT do is see through a WRAPPER. `sudo rm -rf
 * /` reads as `sudo:rm`, `find . | xargs rm -rf` as `xargs:rm`, and `sh -c
 * "rm -rf x"` as `sh:-c`. A rule on the wrapper catches those; a rule on `rm`
 * does not. Unwrapping them is an arms race and each one takes options of its
 * own (`sudo -u alice cmd`), so a naive strip would name the wrong command —
 * which is worse than naming the wrapper honestly.
 */
describe('shellRuleArgs sees the command, not the token before it', () => {
  it('skips a leading environment assignment', () => {
    expect(shellRuleArgs('FOO=1 rm -rf /tmp/x')).toEqual(['rm:-rf']);
    expect(shellRuleArgs('A=1 B=2 npm test')).toEqual(['npm:test']);
  });

  it('skips the brace of a group, the way it already skips a paren', () => {
    // Exactly one command: the closing brace is not one, and under an
    // allow-list a `}` key would fail the every-command-allowed test and
    // block a legitimate group.
    expect(shellRuleArgs('{ rm -rf /tmp/x; }')).toEqual(['rm:-rf']);
    expect(shellRuleArgs('(rm -rf /tmp/x)')).toEqual(['rm:-rf']);
  });

  it('leaves find -exec alone, which is why { is not a separator', () => {
    // The brace here is an argument, not a group. Splitting on it would make
    // two keys out of one command and neither would be `find`.
    expect(shellRuleArgs('find . -name x -exec rm {} \\;')[0]).toBe('find:.');
  });

  it('still finds every command in a chain', () => {
    expect(shellRuleArgs('npm test && FOO=1 rm -rf /tmp/x')).toEqual([
      'npm:test',
      'rm:-rf',
    ]);
  });

  it('names the wrapper when it cannot see past one', () => {
    // Stated rather than silently half-solved: a rule on `sudo` catches this,
    // a rule on `rm` does not.
    expect(shellRuleArgs('sudo rm -rf /')).toEqual(['sudo:rm']);
    expect(shellRuleArgs('sh -c "rm -rf /tmp/x"')).toEqual(['sh:-c']);
  });

  it('an assignment on its own is not a command', () => {
    expect(shellRuleArgs('FOO=1')).toEqual([]);
  });
});

describe('sessions — the action is the thing a rule is about', () => {
  it('answers the action, so `sessions(delete)` can be denied', () => {
    // It answered null before, so no rule could match any use of this tool —
    // including the one that removes chats for good.
    expect(extractFirstArg('sessions', { action: 'delete', ids: ['a'] })).toBe('delete');
    expect(extractFirstArg('sessions', { action: 'list' })).toBe('list');
  });

  it('and null when there is no action to name', () => {
    expect(extractFirstArg('sessions', {})).toBeNull();
    expect(extractFirstArg('sessions', { action: 7 })).toBeNull();
  });
});
