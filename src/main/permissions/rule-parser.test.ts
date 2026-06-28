import { describe, it, expect } from 'vitest';
import { ruleMatches } from './rule-parser';
import type { PermissionRule } from '../../shared/types';

function rule(pattern: string, effect: 'allow' | 'deny' = 'allow'): PermissionRule {
  return { pattern, effect, source: 'global' };
}

describe('ruleMatches — alias-aware tool names', () => {
  it('a Bash(...) rule matches a call the model emitted as execute_command', () => {
    // Without canonicalisation this returned false → the deny rule silently
    // failed to block the shell call (the security bug).
    expect(ruleMatches(rule('Bash(git:*)', 'deny'), 'execute_command', 'git:status')).toBe(true);
  });

  it('an execute_command rule matches a Bash-named call', () => {
    expect(ruleMatches(rule('execute_command'), 'Bash', null)).toBe(true);
  });

  it('arg glob still applies after canonicalisation', () => {
    expect(ruleMatches(rule('Edit(src/*)'), 'replace_in_file', 'src/a.ts')).toBe(true);
    expect(ruleMatches(rule('Edit(src/*)'), 'replace_in_file', 'lib/a.ts')).toBe(false);
  });

  it('a non-matching tool name still returns false', () => {
    expect(ruleMatches(rule('Read(*)'), 'execute_command', 'anything')).toBe(false);
  });

  it('wildcard tool matches any canonical name', () => {
    expect(ruleMatches(rule('*'), 'execute_command', 'rm')).toBe(true);
  });
});
