import { describe, it, expect } from 'vitest';
import { parseRulesFile } from './rules-load';

/**
 * A permissions file that cannot be read meant "no permissions".
 *
 * `PermissionRulesStore.readFile` was one `try` around everything, answering
 * `[]` for all of it: the file is absent, the JSON has a trailing comma, the
 * mode bits say no, `data.rules` is not an array. Only the first of those is
 * "no rules".
 *
 * The direction matters here more than anywhere else this sweep has looked.
 * A DENY rule the user wrote is a protection, and a mistyped comma removed
 * every one of them at once — silently, with the engine then allowing exactly
 * what they had blocked. The store's own comment guards the smaller case, "a
 * project file shouldn't be able to re-enable something the user blocked at
 * the user level"; a malformed file did not re-enable one rule, it dropped
 * the lot.
 *
 * So: absent is empty, unreadable is a FAILURE, and one bad entry costs one
 * entry rather than the file. A rule that does not parse is not a rule that
 * allows.
 */

const wrap = (rules: unknown) => JSON.stringify({ rules });

describe('parseRulesFile', () => {
  it('reads the rules and stamps them with their tier', () => {
    const out = parseRulesFile(
      wrap([
        { pattern: 'execute_command(rm*)', effect: 'deny' },
        { pattern: 'read_file(*)', effect: 'allow' },
      ]),
      'workspace'
    );
    expect(out.failure).toBeNull();
    expect(out.skipped).toBe(0);
    expect(out.rules).toEqual([
      { pattern: 'execute_command(rm*)', effect: 'deny', source: 'workspace' },
      { pattern: 'read_file(*)', effect: 'allow', source: 'workspace' },
    ]);
  });

  it('an empty rules array is a real answer, not a failure', () => {
    const out = parseRulesFile(wrap([]), 'global');
    expect(out).toEqual({ rules: [], failure: null, skipped: 0 });
  });

  it('but a file that is not JSON is a FAILURE, not an empty rule set', () => {
    const out = parseRulesFile('{ "rules": [ { "pattern": "x", "effect": "deny" }, ] }', 'global');
    expect(out.rules).toEqual([]);
    expect(out.failure).toBeTruthy();
    expect(out.failure).toMatch(/JSON|token|parse/i);
  });

  it('and so is JSON whose `rules` is not an array', () => {
    // `data.rules.map` threw here and the catch read it as an empty file.
    expect(parseRulesFile('{"rules":{}}', 'global').failure).toBeTruthy();
    expect(parseRulesFile('{}', 'global').failure).toBeTruthy();
    expect(parseRulesFile('null', 'global').failure).toBeTruthy();
  });

  it('keeps the rules that parse and counts the ones that do not', () => {
    // One typo costs one rule. Dropping the file is how a deny disappears
    // because an unrelated line below it was malformed.
    const out = parseRulesFile(
      wrap([
        { pattern: 'execute_command(rm*)', effect: 'deny' },
        { pattern: 'read_file(*)', effect: 'alow' },
        { effect: 'deny' },
        { pattern: 42, effect: 'deny' },
        { pattern: 'write_to_file(*)', effect: 'allow' },
      ]),
      'global'
    );
    expect(out.rules.map((r) => r.pattern)).toEqual([
      'execute_command(rm*)',
      'write_to_file(*)',
    ]);
    expect(out.skipped).toBe(3);
    expect(out.failure).toBeNull();
  });

  it('a rule with a typo in its effect is dropped, never read as allow', () => {
    // The unsafe direction: `effect: 'alow'` is not 'deny', so a matcher
    // asking "does anything deny this" would answer no and the call would
    // run. It never reaches the matcher now.
    const out = parseRulesFile(wrap([{ pattern: 'execute_command(*)', effect: 'alow' }]), 'global');
    expect(out.rules).toEqual([]);
    expect(out.skipped).toBe(1);
  });

  it('ignores extra fields rather than refusing a rule for carrying them', () => {
    const out = parseRulesFile(
      wrap([{ pattern: 'read_file(*)', effect: 'allow', note: 'mine', source: 'workspace' }]),
      'global'
    );
    // `source` is the TIER, decided here — a file cannot claim to be the
    // other tier and jump the precedence the store's comment is about.
    expect(out.rules).toEqual([{ pattern: 'read_file(*)', effect: 'allow', source: 'global' }]);
  });
});
