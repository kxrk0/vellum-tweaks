import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { faultShapeOf } from '../telemetry/tool-metrics';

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

  /**
   * The REASON belongs on the first line, and this builder never put it there.
   *
   * `plugin-tool-builder.ts` was fixed for exactly this and its comment cites
   * the evidence: "six `design_contrast` failures in one archived
   * conversation, all recorded as `<value> — exit <n>`". `design_contrast` is
   * declared in `resources/skills/vellum-design/SKILL.md` — it is a SKILL
   * tool, so it is built HERE and not there. The fix landed on the sibling of
   * the file that runs the tool it was measured on, and mining the archive
   * again on 2026-09-22 still reports `7 design_contrast: <value> — exit <n>`.
   */
  const runSkillTool = (output: string, code: number | null, timedOut = false) =>
    buildSkillTool('dr', { name: 'design_contrast', description: 'd', command: 'py c.py' }, '/s')
      .execute(
        {},
        {
          workspace: { getRoot: () => '/repo' },
          terminal: { run: async () => ({ output, code, timedOut }) },
        } as never
      );

  it('puts the reason on the head line, not just the exit code', async () => {
    const result = await runSkillTool('\n\nContrast 2.1:1 fails AA on .hero-sub\nmore detail\n', 1);
    const first = result.content.split('\n')[0]!;
    expect(first).toContain('exit 1');
    expect(first).toContain('Contrast');
    // Still the whole body underneath — the head is a summary, not a cut.
    expect(result.content).toContain('more detail');
  });

  it('so two different failures are two different shapes', async () => {
    // The harm, stated with the function that causes it: `faultShapeOf` keeps
    // the FIRST LINE and blanks its numbers and quoted values, and it is the
    // whole of what the telemetry — and therefore Marginalia's pitfalls —
    // ever learns from a failure. A head of command-plus-code masks to
    // `<value> — exit <n>` whatever went wrong, so every failing skill tool
    // in a workspace collapsed into one indistinguishable bucket.
    const a = await runSkillTool('Contrast 2.1:1 fails AA on .hero-sub', 1);
    const b = await runSkillTool('Unknown colour name: "midnite"', 1);
    expect(faultShapeOf(a.content)).not.toBe(faultShapeOf(b.content));
  });

  it('keeps the head short when a script dumps a paragraph on its first line', async () => {
    const result = await runSkillTool('x'.repeat(400), 1);
    expect(result.content.split('\n')[0]!.length).toBeLessThan(200);
  });

  it('and puts no head on a success, where there is no reason to give', async () => {
    // The head carries a REASON. A success has none, and its body sits right
    // below — repeating the first line into the status would be noise on
    // every passing call, which in a design loop is most of them.
    const result = await runSkillTool('Contrast 7.2:1 passes AA on .hero-sub', 0);
    expect(result.content.split('\n')[0]!).toBe('`py c.py` — OK');
    expect(result.isError).toBeUndefined();
  });

  it('says nothing extra when the script failed silently', async () => {
    const result = await runSkillTool('', 1);
    expect(result.content.split('\n')[0]!).toContain('exit 1');
    expect(result.content).toContain('(no output)');
  });

  it('and a timeout is an exit here too, as it is everywhere else', async () => {
    // The sibling says `exit` and so does `execute_command`; this one said
    // nothing, and an absent kind reads as `fault` — so a skill tool that
    // timed out was counted against `toolFaultRate`, the rate that reaches
    // the system prompt as "this tool is unreliable here".
    const result = await runSkillTool('half a run', null, true);
    expect(result.isError).toBe(true);
    expect(result.errorKind).toBe('exit');
    expect(result.content).toContain('timed out');
    expect(result.content).toContain('half a run');
  });

  it('and neither builder formats this itself — one fold, or they drift again', () => {
    // They already did: the head landed on one and not the other, and the
    // evidence for it came from a tool only the other one builds.
    const read = (rel: string) =>
      stripComments(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
    for (const rel of ['skills/skill-tools.ts', 'tools/plugin-tool-builder.ts']) {
      const src = read(rel);
      // The MODULE, not a spelling of the path: one lives in `tools/` and the
      // other imports across a directory, so `'./…'` and `'../tools/…'` are
      // the same fact.
      expect(src).toMatch(/import \{[^}]*commandToolOutcome[^}]*\} from '[^']*command-tool-result'/);
      expect(src).toMatch(/return commandToolOutcome\(/);
      // The hand-rolled shape is what drifted; it must not come back.
      expect(src).not.toMatch(/code === 0 \? 'OK' :/);
    }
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
