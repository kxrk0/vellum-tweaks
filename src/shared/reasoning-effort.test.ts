import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => process.cwd(), getVersion: () => '0.0.0' } }));

import { EFFORT_HONOURED_BY, effortSummary, parseEffortArgs } from './reasoning-effort';
import { PROVIDER_ENV_VARS } from './provider-env';
import type { ProviderId } from './types';

const { getProvider } = await import('../main/providers/registry');

describe('which providers honour effort', () => {
  it('is exactly the providers whose adapter says so — the list users are shown cannot drift from the fact', () => {
    const honouring = (Object.keys(PROVIDER_ENV_VARS) as ProviderId[]).filter((id) => getProvider(id)?.honoursEffort === true);
    expect([...honouring].sort()).toEqual([...EFFORT_HONOURED_BY].sort());
  });
});

describe('parseEffortArgs', () => {
  it('reads a level, the words for default, nothing, and a mistake', () => {
    expect(parseEffortArgs(' Low ')).toEqual({ kind: 'set', effort: 'low' });
    expect(parseEffortArgs('default')).toEqual({ kind: 'set', effort: null });
    expect(parseEffortArgs('off')).toEqual({ kind: 'set', effort: null });
    expect(parseEffortArgs('')).toEqual({ kind: 'show' });
    expect(parseEffortArgs('maximum')).toMatchObject({ kind: 'error', message: expect.stringContaining('low, medium, high') });
  });
});

describe('effortSummary', () => {
  it('says when a setting changes nothing for the provider in use', () => {
    expect(effortSummary('low', 'ollama')).toBe('Reasoning effort: low.');
    expect(effortSummary('low', 'deepseek')).toMatch(/deepseek has no verified effort setting/);
    expect(effortSummary(null, 'deepseek')).toBe("Reasoning effort: the provider's default.");
    expect(effortSummary('high', null)).toBe('Reasoning effort: high.');
  });
});
