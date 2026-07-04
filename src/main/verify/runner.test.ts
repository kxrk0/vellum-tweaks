import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-verify-test' } }));
vi.mock('../core/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import type { VerifyConfig } from '@shared/types';
import { parseErrorCount, VerificationRunner } from './runner';

function makeRunner(): VerificationRunner {
  const stub = {} as never;
  return new VerificationRunner(stub, stub, stub);
}

describe('parseErrorCount', () => {
  it('typecheck — counts `error TSxxxx` occurrences (ANSI-stripped)', () => {
    const out =
      'src/a.ts(10,5): error TS2304: Cannot find name x.\n' +
      'src/b.ts(2,1): error TS2552: Did you mean y.\n';
    expect(parseErrorCount('typecheck', out)).toBe(2);
  });

  it('typecheck — no errors → undefined', () => {
    expect(parseErrorCount('typecheck', 'clean build, no problems')).toBeUndefined();
  });

  it('lint — sums errorCount across the eslint JSON report (ignoring leading noise)', () => {
    const report = JSON.stringify([
      { filePath: 'a.ts', errorCount: 3 },
      { filePath: 'b.ts', errorCount: 1 },
      { filePath: 'c.ts', errorCount: 0 },
    ]);
    expect(parseErrorCount('lint', `> eslint\n${report}`)).toBe(4);
  });

  it('lint — non-JSON output → undefined', () => {
    expect(parseErrorCount('lint', 'eslint crashed: cannot find config')).toBeUndefined();
  });

  it('tests — parses "N failed"', () => {
    expect(parseErrorCount('tests', 'Tests  3 failed | 40 passed (43)')).toBe(3);
  });

  it('tests — no failures mentioned → undefined', () => {
    expect(parseErrorCount('tests', 'Tests  40 passed (40)')).toBeUndefined();
  });
});

describe('getAutoStages', () => {
  const cfg = (over: Partial<VerifyConfig>): VerifyConfig => ({
    enabled: true,
    stages: [
      { stage: 'typecheck', enabled: true },
      { stage: 'lint', enabled: true },
      { stage: 'tests', enabled: true },
    ],
    blockOnFail: true,
    ...over,
  });

  it('defaults to typecheck-only when autoStages is unset (legacy config)', () => {
    const r = makeRunner();
    r.setConfig(cfg({ autoStages: undefined }));
    expect(r.getAutoStages()).toEqual(['typecheck']);
  });

  it('honors configured autoStages', () => {
    const r = makeRunner();
    r.setConfig(cfg({ autoStages: ['typecheck', 'tests'] }));
    expect(r.getAutoStages()).toEqual(['typecheck', 'tests']);
  });

  it('drops a requested stage that is globally disabled', () => {
    const r = makeRunner();
    r.setConfig(
      cfg({
        stages: [
          { stage: 'typecheck', enabled: true },
          { stage: 'lint', enabled: false },
          { stage: 'tests', enabled: true },
        ],
        autoStages: ['typecheck', 'lint', 'tests'],
      })
    );
    expect(r.getAutoStages()).toEqual(['typecheck', 'tests']);
  });

  it('returns empty when no requested stage is enabled (auto-verify no-ops)', () => {
    const r = makeRunner();
    r.setConfig(
      cfg({
        stages: [{ stage: 'typecheck', enabled: false }],
        autoStages: ['typecheck'],
      })
    );
    expect(r.getAutoStages()).toEqual([]);
  });
});
