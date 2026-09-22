// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatArchitecture, architectureReloadLine } from './architecture-summary';
import type { ArchRule, ArchRuleViolation } from '@shared/types';

const rule = (over: Partial<ArchRule> = {}): ArchRule =>
  ({
    id: 'no-ui-to-main',
    kind: 'forbidden-import',
    description: 'the renderer may not import main',
    severity: 'error',
    ...over,
  }) as ArchRule;

const violation = (over: Partial<ArchRuleViolation> = {}): ArchRuleViolation =>
  ({
    ruleId: 'no-ui-to-main',
    severity: 'error',
    message: 'imports ../main/agent',
    path: 'src/renderer/src/App.tsx',
    line: 12,
    ...over,
  }) as ArchRuleViolation;

describe('the architecture report', () => {
  it('leads with the breakage when the file does not parse', () => {
    const out = formatArchitecture({
      config: { rules: [] },
      error: 'architecture.yaml could not be parsed, so no rule is in effect: bad indentation.',
      violations: [],
    });
    expect(out).toContain('NOT IN EFFECT');
    expect(out).toContain('bad indentation');
    // The distinction that matters: this is not "no rules declared".
    expect(out).not.toMatch(/None declared/);
  });

  it('says none are declared when that is simply true', () => {
    const out = formatArchitecture({ config: { rules: [] }, error: null, violations: [] });
    expect(out).toMatch(/None declared/);
    expect(out).toContain('.vellum/architecture.yaml');
  });

  it('lists the rules, errors before warnings', () => {
    const out = formatArchitecture({
      config: { rules: [rule({ id: 'soft', severity: 'warning' }), rule()] },
      error: null,
      violations: [],
    });
    expect(out.indexOf('no-ui-to-main')).toBeLessThan(out.indexOf('soft'));
  });

  it('says the workspace passes when it does', () => {
    const out = formatArchitecture({ config: { rules: [rule()] }, error: null, violations: [] });
    expect(out).toMatch(/passes every rule/);
  });

  it('counts violations by severity and cites each one', () => {
    const out = formatArchitecture({
      config: { rules: [rule()] },
      error: null,
      violations: [violation(), violation({ severity: 'warning', path: 'src/x.ts', line: 3 })],
    });
    expect(out).toContain('1 error(s), 1 warning(s)');
    expect(out).toContain('src/renderer/src/App.tsx:12');
    expect(out).toContain('[no-ui-to-main]');
  });

  it('caps a long violation list and says how many it cut', () => {
    const many = Array.from({ length: 26 }, (_, i) => violation({ path: `src/f${i}.ts` }));
    const out = formatArchitecture({ config: { rules: [rule()] }, error: null, violations: many });
    expect(out).toContain('and 6 more');
    expect(out).not.toContain('src/f21.ts');
  });
});

describe('the reload line', () => {
  it('says why the rules are off rather than reporting zero rules', () => {
    const line = architectureReloadLine({ rules: [] }, 'could not be parsed: x');
    expect(line).toMatch(/not in effect/i);
    expect(line).toContain('could not be parsed');
  });

  it('counts the rules that are on', () => {
    expect(architectureReloadLine({ rules: [rule(), rule()] }, null)).toContain('2 rules');
    expect(architectureReloadLine({ rules: [rule()] }, null)).toContain('1 rule ');
  });

  it('distinguishes an empty file from a broken one', () => {
    expect(architectureReloadLine({ rules: [] }, null)).toMatch(/no rules declared/);
  });
});
