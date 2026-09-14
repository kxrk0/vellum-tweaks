import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-skills-test' } }));

import { extractSteps } from './loader';
import { renderSkillCommand, buildSkillTool } from './skill-tools';
import { filesForSkill, buildCheckReport } from '../agent/skill-checks';
import { formatSkillBody, formatCheckOutput } from '../tools/skill-tool';

describe('extractSteps', () => {
  it('reads the numbered headings as the procedure', () => {
    const body = [
      '# Design review',
      'intro prose',
      '## 1. The direction',
      'text',
      '## 2. The subject — where everything comes from',
      '### 3. Prove it',
      '## Not numbered',
    ].join('\n');
    expect(extractSteps(body)).toEqual([
      'The direction',
      'The subject — where everything comes from',
      'Prove it',
    ]);
  });

  it('returns nothing for a body with no numbered sections', () => {
    expect(extractSteps('# Title\n\n## Setup\n\ntext')).toEqual([]);
  });
});

describe('formatSkillBody', () => {
  it('leads with the steps and tells the model where to put them', () => {
    const out = formatSkillBody('vellum-design', '/skills/dr', 'body text', ['One', 'Two']);
    expect(out).toContain('update_plan');
    expect(out.indexOf('1. One')).toBeLessThan(out.indexOf('body text'));
    expect(out).toContain('2. Two');
  });

  it('says nothing about steps when the skill has none', () => {
    const out = formatSkillBody('x', '/d', 'body');
    expect(out).not.toContain('update_plan');
  });
});

describe('formatCheckOutput', () => {
  it('marks who ran the command', () => {
    const out = formatCheckOutput([{ name: 'audit', output: 'clean', code: 0 }]);
    expect(out).toContain('ran-by="harness"');
    expect(out).toContain('audit — OK');
  });

  it('is empty when nothing ran', () => {
    expect(formatCheckOutput([])).toBe('');
  });
});

describe('renderSkillCommand', () => {
  it('substitutes an argument', () => {
    expect(renderSkillCommand('node audit.mjs {{file}}', { file: 'index.html' }, '/s')).toBe(
      'node audit.mjs index.html'
    );
  });

  it('resolves the skill directory without asking the caller for it', () => {
    expect(renderSkillCommand('node {{skill_dir}}/audit.mjs', {}, '/s/dr')).toBe(
      'node /s/dr/audit.mjs'
    );
  });

  it('refuses a value that could break out of the command', () => {
    expect(() => renderSkillCommand('echo {{x}}', { x: 'a; rm -rf /' }, '/s')).toThrow(/shell/);
    expect(() => renderSkillCommand('echo {{x}}', { x: '$(whoami)' }, '/s')).toThrow(/shell/);
  });

  it('accepts a Windows path — that is what these tools are handed here', () => {
    const winPath = String.raw`src\\styles\\app.css`;
    expect(winPath).toContain('\\');
    expect(renderSkillCommand('node a.mjs {{files}}', { files: winPath }, '/s')).toBe(
      `node a.mjs ${winPath}`
    );
  });

  it('accepts a product name in any alphabet', () => {
    // An allow-list of ASCII letters refused "Sırt" and sent the model
    // transliterating instead of designing (eval run 2026-09-14).
    expect(renderSkillCommand('py d.py --seed {{s}}', { s: 'Sırt Letterpress' }, '/s')).toBe(
      'py d.py --seed Sırt Letterpress'
    );
    expect(renderSkillCommand('py d.py --seed {{s}}', { s: '山手工房' }, '/s')).toBe(
      'py d.py --seed 山手工房'
    );
  });

  it('still refuses the characters a shell would act on', () => {
    const dangerous = ['a"b', 'a;b', 'a|b', 'a&b', 'a$b', 'a`b', 'a\nb', 'trailing\n'];
    for (const bad of dangerous) {
      expect(() => renderSkillCommand('echo {{x}}', { x: bad }, '/s'), bad).toThrow();
    }
  });

  it('refuses a missing argument rather than running a half-built command', () => {
    expect(() => renderSkillCommand('node {{file}}', {}, '/s')).toThrow(/missing required/);
  });
});

describe('buildSkillTool', () => {
  it('names the skill in the description so a stray tool can be traced', () => {
    const tool = buildSkillTool(
      'vellum-design',
      { name: 'design_audit', description: 'Audit the page', command: 'node a.mjs' },
      '/s/dr'
    );
    expect(tool.definition.name).toBe('design_audit');
    expect(tool.definition.description).toContain('[skill: vellum-design]');
  });

  it('reports a non-zero exit as the tool\'s own answer, not a harness fault', async () => {
    const tool = buildSkillTool(
      'dr',
      { name: 'a', description: 'd', command: 'node a.mjs' },
      '/s'
    );
    const result = await tool.execute(
      {},
      {
        workspace: { getRoot: () => '/repo' },
        terminal: { run: async () => ({ output: '3 problems', code: 3, timedOut: false }) },
      } as never
    );
    expect(result.isError).toBe(true);
    expect(result.errorKind).toBe('exit');
    expect(result.content).toContain('3 problems');
  });
});

describe('filesForSkill', () => {
  it('narrows to the files the skill declares it covers', () => {
    expect(filesForSkill(['src/a.ts', 'site/index.html'], ['**/*.html'])).toEqual([
      'site/index.html',
    ]);
  });

  it('covers everything the turn wrote when the skill declares no paths', () => {
    expect(filesForSkill(['src/a.ts'], [])).toEqual(['src/a.ts']);
  });

  it('matches on the posix path so a Windows checkout behaves the same', () => {
    expect(filesForSkill(['site\\index.html'], ['**/*.html'])).toEqual(['site\\index.html']);
  });
});

describe('buildCheckReport', () => {
  it('says the harness ran it and hands back the output', () => {
    const report = buildCheckReport([
      { skill: 'vellum-design', name: 'audit', output: 'MUST FIX: contrast 2.1:1', code: 3 },
    ]);
    expect(report).toContain('[vellum-design] audit — exited 3');
    expect(report).toContain('MUST FIX: contrast 2.1:1');
    expect(report).toContain('not a request to re-run it');
  });

  it('keeps the tail of a long output — the summary lives there', () => {
    const output = `${'x'.repeat(9000)}\nFAILED: 2 problems`;
    const report = buildCheckReport([{ skill: 's', name: 'c', output, code: 1 }]);
    expect(report).toContain('FAILED: 2 problems');
    expect(report).toContain('earlier characters hidden');
  });
});
