import { describe, it, expect, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false } }));

import { extractSteps } from './loader';

/**
 * The vellum-design skill, held to its own contract.
 *
 * A skill whose scripts fail is worse than no skill: the model is told to
 * measure something, the measurement errors, and it carries on with a claim it
 * cannot support. `selftest.py` is the skill's own proof — this runs it, and
 * checks the parts of the skill the HARNESS depends on (the frontmatter shape,
 * the tool templates, the step list) from this side of the boundary.
 */

const SKILL = join(process.cwd(), 'resources', 'skills', 'vellum-design');
const raw = readFileSync(join(SKILL, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const frontmatter = yaml.load(raw.match(/^---\n([\s\S]*?)\n---/)![1]!) as {
  name: string;
  description: string;
  paths: string[];
  checks: { run: string; when: string; name?: string }[];
  tools: {
    name: string;
    description: string;
    command: string;
    input_schema: { properties: Record<string, unknown>; required: string[] };
  }[];
};

/** Python is how this skill measures anything; without it there is nothing to test. */
function pythonBin(): string | null {
  for (const candidate of ['python', 'python3', 'py']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return null;
}

const python = pythonBin();
const withPython = python ? it : it.skip;

describe('vellum-design — the frontmatter the harness reads', () => {
  it('declares itself for the files it covers', () => {
    expect(frontmatter.name).toBe('vellum-design');
    expect(frontmatter.paths).toContain('**/*.html');
    expect(frontmatter.paths).toContain('**/*.tsx');
    expect(frontmatter.description.length).toBeGreaterThan(80);
  });

  it('has the harness run its audit at turn end, on the lines that changed', () => {
    const check = frontmatter.checks[0]!;
    expect(check.when).toBe('turn-end');
    expect(check.run).toContain('$VELLUM_SKILL_DIR');
    expect(check.run).toContain('$VELLUM_TOUCHED_FILES');
    expect(check.run).toContain('--diff');
  });

  it('every tool template names arguments the schema declares', () => {
    for (const tool of frontmatter.tools) {
      const vars = [...tool.command.matchAll(/\{\{([a-z_]+)\}\}/g)]
        .map((m) => m[1]!)
        .filter((v) => v !== 'skill_dir');
      for (const name of vars) {
        expect(
          Object.keys(tool.input_schema.properties),
          `${tool.name} template uses {{${name}}}`
        ).toContain(name);
      }
      // Every argument is required: the renderer refuses an empty value, so an
      // optional one would fail at call time rather than at read time.
      expect(new Set(tool.input_schema.required)).toEqual(new Set(vars));
    }
  });

  it('ships the scripts its tools call', () => {
    for (const tool of frontmatter.tools) {
      const script = tool.command.match(/scripts\/([a-z_]+\.py)/)![1]!;
      expect(existsSync(join(SKILL, 'scripts', script)), script).toBe(true);
    }
  });

  it('reads as a numbered procedure, so run_skill can hand back steps', () => {
    const body = raw.replace(/^---\n[\s\S]*?\n---\n/, '');
    const steps = extractSteps(body);
    expect(steps.length).toBeGreaterThanOrEqual(6);
    expect(steps[0]).toMatch(/direction/i);
    expect(steps[steps.length - 1]).toMatch(/decided/i);
  });

  it('carries a corpus, not a promise of one', () => {
    for (const file of ['styles.csv', 'palettes.csv', 'type-pairs.csv', 'motion.csv', 'rules.csv', 'icon-sets.csv']) {
      const path = join(SKILL, 'data', file);
      expect(existsSync(path), file).toBe(true);
      // Header plus rows — a file with only a header is an empty table.
      expect(readFileSync(path, 'utf8').trim().split('\n').length, file).toBeGreaterThan(6);
    }
  });
});

describe('vellum-design — the tools themselves', () => {
  withPython('pass their own self-test on this machine', () => {
    const out = execFileSync(python!, [join(SKILL, 'scripts', 'selftest.py')], {
      encoding: 'utf8',
      cwd: join(SKILL, 'scripts'),
    });
    expect(out).toContain('All checks passed');
  });

  withPython('audit exits with the number of MUST FIX findings', () => {
    // The skill's own reference page is the fixture: it must be clean.
    const probe = spawnSync(
      python!,
      [join(SKILL, 'scripts', 'audit.py'), join(SKILL, 'references', 'law.md')],
      { encoding: 'utf8' }
    );
    expect(probe.status).toBe(0);
  });

  withPython('contrast refuses to call an unreadable pair readable', () => {
    const probe = spawnSync(
      python!,
      [join(SKILL, 'scripts', 'contrast.py'), '#777777 on #808080'],
      { encoding: 'utf8' }
    );
    expect(probe.status).toBe(1);
    expect(probe.stdout).toContain('FAILS');
  });
});

describe('vellum-design — the turn-end audit on the files a turn wrote', () => {
  // The harness runs `audit.py --diff` on what a turn touched. `git diff`
  // shows nothing for a file git does not track, so every page a turn
  // CREATED was reported "no change" and audited not at all; outside a
  // repository the check was a MUST FIX about git rather than the design.
  const PAGE = '<style>body{min-width:900px}</style>\n';
  const inDir = (setup: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'vlm-audit-'));
    try {
      setup(dir);
      return spawnSync(python!, [join(SKILL, 'scripts', 'audit.py'), '--diff', 'index.html'], { cwd: dir, encoding: 'utf8' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });

  withPython('audits all of a file the turn created, not none of it', () => {
    const probe = inDir((dir) => {
      git(dir, 'init', '-q');
      writeFileSync(join(dir, 'index.html'), PAGE);
    });
    expect(probe.stdout).toContain('min-width wider than a phone');
    expect(probe.stdout).not.toContain('no change to this file');
    expect(probe.status).toBe(1);
  });

  withPython('audits the whole file outside a repository, and does not blame git', () => {
    const probe = inDir((dir) => writeFileSync(join(dir, 'index.html'), PAGE));
    expect(probe.stdout).toContain('no git repository — audited the whole file');
    expect(probe.stdout).not.toContain('--diff needs a git repository');
    expect(probe.stdout).toContain('min-width wider than a phone');
  });

  withPython('still measures only the change on a file git tracks', () => {
    const probe = inDir((dir) => {
      git(dir, 'init', '-q');
      git(dir, 'config', 'user.email', 't@vellum.invalid');
      git(dir, 'config', 'user.name', 't');
      git(dir, 'config', 'commit.gpgsign', 'false');
      writeFileSync(join(dir, 'index.html'), PAGE);
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', 'base');
      writeFileSync(join(dir, 'index.html'), `${PAGE}<p>added</p>\n`);
    });
    expect(probe.stdout).not.toContain('min-width wider than a phone');
    expect(probe.status).toBe(0);
  });
});
