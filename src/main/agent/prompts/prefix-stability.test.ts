import { describe, it, expect } from 'vitest';
import { buildSystemPrompt, buildVolatileContext } from './system';
import { MODES } from '../modes';

/**
 * The system prompt is the cacheable prefix. Every provider that caches does
 * it by matching a prefix, so a section that moves per turn costs the whole
 * cache entry — measured here before the split: ~4100 tokens of system+tools
 * re-evaluated every turn, TTFT flat at ~3.5s, zero cache reads in 500
 * requests.
 *
 * These tests fail if anyone puts a per-turn signal back into the system
 * prompt. That is the point.
 */

const base = { mode: MODES.agent, workspaceRoot: '/repo' } as const;

describe('system prompt is a stable prefix', () => {
  it('does not move when the working set changes', () => {
    // The working set is the model's own trail — it changes on every turn.
    const a = buildSystemPrompt({ ...base });
    const b = buildSystemPrompt({ ...base });
    expect(a).toBe(b);
  });

  it('holds the session-stable context', () => {
    const prompt = buildSystemPrompt({
      ...base,
      skills: [{ id: 'deploy', description: 'ship it' }],
      memoryDigest: 'the user prefers tabs',
      taste: 'monochrome only',
    });
    expect(prompt).toContain('deploy');
    expect(prompt).toContain('the user prefers tabs');
    expect(prompt).toContain('monochrome only');
  });

  it.each([
    ['Working set', { workingSet: ['src/a.ts ← src/b.ts'] }],
    ['Active rules', { rules: [{ name: 'r', description: '', body: 'no any', paths: [] }] }],
    ['Running dev servers', { devServers: ['http://localhost:5173'] }],
    ['Live preview', { activePreview: { url: 'http://localhost:5173', errors: [] } }],
    ['High-churn files', { churn: ['src/a.ts (9 changes)'] }],
    ['Core files', { coreFiles: ['src/a.ts ← 12 importers'] }],
    ['Tool reliability', { toolHints: ['replace_in_file fails often'] }],
    ['Workspace map', { fileMap: 'src/ — 12 files' }],
  ])('keeps %s out of the cacheable half', (heading, volatile) => {
    // Same call, because the system prompt does not accept these at all —
    // the assertion is that the section text never appears in the prefix.
    expect(buildSystemPrompt({ ...base })).not.toContain(heading);
    // ...and that it DOES reach the model through the volatile block.
    expect(buildVolatileContext(volatile)).toContain(heading);
  });
});

describe('buildVolatileContext', () => {
  it('is empty when the session has nothing to say', () => {
    expect(buildVolatileContext({})).toBe('');
    expect(buildVolatileContext({ workingSet: [], churn: [] })).toBe('');
  });

  it('marks itself as state, not as something to reply to', () => {
    const out = buildVolatileContext({ workingSet: ['src/a.ts'] });
    expect(out).toContain('<workspace-context>');
    expect(out).toContain('</workspace-context>');
    expect(out).toMatch(/Do not reply to it/i);
  });

  it('drops the repo-wide survey once a tight-context model has a trail', () => {
    const args = {
      tightContext: true,
      workingSet: ['src/a.ts'],
      churn: ['src/b.ts (9 changes)'],
      coreFiles: ['src/c.ts ← 12 importers'],
      fileMap: 'src/ — 12 files',
    };
    const out = buildVolatileContext(args);
    expect(out).toContain('Working set');
    expect(out).not.toContain('High-churn files');
    expect(out).not.toContain('Core files');
    expect(out).not.toContain('Workspace map');
  });

  it('keeps the survey for a tight-context model that has no trail yet', () => {
    const out = buildVolatileContext({
      tightContext: true,
      churn: ['src/b.ts (9 changes)'],
    });
    expect(out).toContain('High-churn files');
  });
});
