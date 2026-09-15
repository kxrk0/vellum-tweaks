import { describe, it, expect } from 'vitest';
import { roleOf, factsFrom, verifiable, renderCommand, firstFailureLine } from './commands';

describe('roleOf — read the command line, not the name', () => {
  it('finds the test runner whatever the script is called', () => {
    expect(roleOf('node scripts/run-tests.mjs --config vitest.web.config.ts')).toBe('test');
    expect(roleOf('playwright test')).toBe('test');
    expect(roleOf('pytest -q')).toBe('test');
  });

  it('separates typecheck from build, which names alone do not', () => {
    expect(roleOf('tsc --noEmit -p tsconfig.node.json')).toBe('typecheck');
    expect(roleOf('electron-vite build')).toBe('build');
  });

  it('knows a dev server from a build', () => {
    expect(roleOf('electron-vite dev --watch')).toBe('dev');
  });

  it('says nothing rather than guessing', () => {
    expect(roleOf('node scripts/publish-release.mjs')).toBeNull();
  });
});

describe('verifiable', () => {
  it('runs the pre-commit set and nothing that hangs or writes', () => {
    const facts = factsFrom({
      test: 'vitest run',
      typecheck: 'tsc --noEmit',
      lint: 'eslint src',
      build: 'electron-vite build',
      dev: 'electron-vite dev --watch',
      release: 'node scripts/publish-release.mjs',
    });
    expect(verifiable(facts).map((f) => f.name).sort()).toEqual(['lint', 'test', 'typecheck']);
  });
});

describe('renderCommand', () => {
  const fact = { name: 'test', command: 'vitest run', role: 'test' as const };

  it('says declared when nothing ran it', () => {
    expect(renderCommand(fact, 'npm run')).toBe('npm run test [test] — vitest run');
  });

  it('says verified with the time it took', () => {
    const verified = { ...fact, verdict: { ok: true, exitCode: 0, ms: 12_400 } };
    expect(renderCommand(verified, 'npm run')).toBe('npm run test [test] — verified, exit 0 in 12s');
  });

  it('says a command FAILS here, and why — that is the fact worth carrying', () => {
    const broken = {
      ...fact,
      verdict: { ok: false, exitCode: 1, ms: 3000, firstFailureLine: 'Error: Cannot find module vitest' },
    };
    expect(renderCommand(broken, 'npm run')).toContain('FAILS here, exit 1');
    expect(renderCommand(broken, 'npm run')).toContain('Cannot find module vitest');
  });
});

describe('firstFailureLine', () => {
  it('skips the banner and finds the diagnosis', () => {
    const out = ['> project@1.0.0 test', '> vitest run', '', 'Error: Cannot find module x', 'exiting'].join('\n');
    expect(firstFailureLine(out)).toBe('Error: Cannot find module x');
  });

  it('falls back to the summary line when nothing looks like a diagnosis', () => {
    expect(firstFailureLine('starting\nrunning\n2 of 3 passed')).toBe('2 of 3 passed');
  });

  it('returns nothing for empty output rather than an empty string', () => {
    expect(firstFailureLine('   \n\n')).toBeUndefined();
  });
});
