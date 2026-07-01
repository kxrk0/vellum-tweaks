import { describe, it, expect } from 'vitest';
import { isToolParallelSafe, isToolIdempotent } from './tool-traits';
import type { ToolCapability } from '../agent/modes';

function t(capability: ToolCapability, over: { parallelSafe?: boolean; idempotent?: boolean } = {}) {
  return { capability, ...over };
}

describe('isToolParallelSafe', () => {
  it('defaults true only for side-effect-free read capabilities', () => {
    expect(isToolParallelSafe(t('read'))).toBe(true);
    expect(isToolParallelSafe(t('mcp-read'))).toBe(true);
    expect(isToolParallelSafe(t('write'))).toBe(false);
    expect(isToolParallelSafe(t('execute'))).toBe(false);
    expect(isToolParallelSafe(t('interact'))).toBe(false);
    expect(isToolParallelSafe(t('mcp-all'))).toBe(false);
    expect(isToolParallelSafe(t('subagent'))).toBe(false);
    expect(isToolParallelSafe(t('log-only'))).toBe(false);
  });

  it('honours an explicit override either way', () => {
    expect(isToolParallelSafe(t('write', { parallelSafe: true }))).toBe(true);
    expect(isToolParallelSafe(t('read', { parallelSafe: false }))).toBe(false);
  });
});

describe('isToolIdempotent', () => {
  it('defaults true only for read-class capabilities', () => {
    expect(isToolIdempotent(t('read'))).toBe(true);
    expect(isToolIdempotent(t('mcp-read'))).toBe(true);
    expect(isToolIdempotent(t('write'))).toBe(false);
    expect(isToolIdempotent(t('execute'))).toBe(false);
  });

  it('honours an explicit override either way', () => {
    expect(isToolIdempotent(t('read', { idempotent: false }))).toBe(false);
    expect(isToolIdempotent(t('execute', { idempotent: true }))).toBe(true);
  });

  it('parallel-safety and idempotency are independent flags', () => {
    // a read tool the author marks non-idempotent (e.g. returns live data) is
    // still parallel-safe but must not be retried.
    const tool = t('read', { idempotent: false });
    expect(isToolParallelSafe(tool)).toBe(true);
    expect(isToolIdempotent(tool)).toBe(false);
  });
});
