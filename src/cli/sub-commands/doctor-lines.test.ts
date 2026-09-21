import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { mcpLine, pluginLine, shortReason } from './doctor-lines';

/**
 * `vellum doctor` could not tell its own failure from an empty setup.
 *
 * Both headless loaders caught everything and returned a zeroed summary, so
 * `mcp 0/0 connected · 0 tools` meant either "nothing configured" or "the
 * loader threw". Until 2026-09-22 the second was the norm in a published
 * install — every `await import` into main failed there — and doctor reported
 * the machine as clean.
 */

describe('mcpLine', () => {
  const base = { serverCount: 0, connectedCount: 0, toolCount: 0, manager: null, failure: null };

  it('says nothing is configured when nothing is', () => {
    expect(mcpLine(base)).toContain('no servers configured');
  });

  it('counts them when there are some', () => {
    expect(mcpLine({ ...base, serverCount: 2, connectedCount: 1, toolCount: 7 })).toContain(
      '1/2 connected · 7 tools'
    );
  });

  it('and says UNAVAILABLE, with the reason, when it never looked', () => {
    // The whole point: this must not read as a clean machine.
    const line = mcpLine({ ...base, failure: 'Cannot find module …/providers/registry.ts' });
    expect(line).toContain('unavailable');
    expect(line).toContain('Cannot find module');
    expect(line).not.toContain('0/0');
  });

  it('a failure outranks a count, even a plausible one', () => {
    // A loader that threw half way could carry both; what it measured before
    // it failed is not a number anybody should read.
    const line = mcpLine({ ...base, serverCount: 3, failure: 'transport closed' });
    expect(line).toContain('unavailable');
    expect(line).not.toContain('3');
  });
});

describe('pluginLine', () => {
  const base = { total: 0, enabled: 0, host: null, failure: null };

  it('separates none-installed from never-looked', () => {
    expect(pluginLine(base)).toContain('none installed');
    expect(pluginLine({ ...base, failure: 'EACCES' })).toContain('unavailable');
  });

  it('counts them when there are some', () => {
    expect(pluginLine({ ...base, total: 3, enabled: 2 })).toContain('2/3 enabled');
  });
});

describe('shortReason', () => {
  it('takes the sentence, not the stack', () => {
    expect(shortReason('Cannot find module x\n    at foo (bar.js:1:1)')).toBe(
      'Cannot find module x'
    );
  });

  it('bounds a long one — doctor is a snapshot somebody pastes', () => {
    expect(shortReason('x'.repeat(200))).toHaveLength(90);
  });

  it('never answers with nothing, which would read as no reason at all', () => {
    expect(shortReason('')).toBe('unknown error');
    expect(shortReason('\n\n')).toBe('unknown error');
  });
});

describe('the loaders record it', () => {
  /**
   * The lines are pure, so every case above passes on loaders whose catch
   * still returns zeros — which is the state this shipped in.
   */
  const read = (rel: string): string =>
    stripComments(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'))
      .split('\r\n')
      .join('\n');

  // The reason has to come FROM the error. `failure:` alone matched a catch
  // that recorded `null`, which is the zeroed summary this replaced.
  const recordsTheError = /catch\s*\(\s*err[\s\S]{0,200}?failure:\s*err instanceof Error \? err\.message/;

  it('the MCP loader puts the reason in its summary', () => {
    expect(read('bridge/mcp-loader.ts')).toMatch(recordsTheError);
  });

  it('the plugin loader does too', () => {
    expect(read('bridge/plugin-loader.ts')).toMatch(recordsTheError);
  });

  it('and doctor prints through the fold rather than building a line itself', () => {
    const src = read('sub-commands/doctor.ts');
    expect(src).toContain("from './doctor-lines'");
    expect(src).toMatch(/lines\.push\(\s*mcpLine\(/);
    expect(src).toMatch(/lines\.push\(\s*pluginLine\(/);
    // The old shapes would go green on a fold that is defined and unreachable.
    expect(src).not.toContain('connected · ');
    expect(src).not.toContain('enabled`');
  });
});
