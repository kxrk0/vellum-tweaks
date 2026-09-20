import { describe, it, expect, vi, beforeEach } from 'vitest';
import { usePermissions } from './permissions';

/**
 * The renderer half of a mode change that was refused.
 *
 * Main now answers `SetMode` with the mode IN FORCE, because
 * `PermissionEngine.setMode` is a deliberate silent no-op while an org policy
 * forces one. The store used to write the REQUESTED mode into `localStorage`
 * and into `mode` before any answer came back — "Optimistic update", by its
 * own comment — which under a lock was an assertion nothing ever corrected.
 *
 * The answer is also what lets `/plan` tell the truth: the broadcast is a
 * round trip away, and the slash announced plan mode before one could
 * arrive.
 */
describe('setMode adopts what main says is in force', () => {
  let asked: string[];

  function api(answer: (mode: string) => string | undefined): void {
    asked = [];
    (globalThis as unknown as { window: unknown }).window = {
      api: {
        permissions: {
          setMode: async (mode: string) => {
            asked.push(mode);
            return answer(mode);
          },
        },
      },
      localStorage: { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() },
    };
  }

  beforeEach(() => {
    usePermissions.setState({ mode: 'bypass-permissions', modeBeforePlan: null });
  });

  it('takes the requested mode when main grants it', async () => {
    api((m) => m);
    const actual = await usePermissions.getState().setMode('plan');
    expect(actual).toBe('plan');
    expect(usePermissions.getState().mode).toBe('plan');
  });

  it('takes the FORCED mode when main refuses', async () => {
    api(() => 'ask');
    const actual = await usePermissions.getState().setMode('plan');
    expect(asked).toEqual(['plan']);
    expect(actual, 'the caller was told its request succeeded').toBe('ask');
    expect(usePermissions.getState().mode, 'the store asserts a mode the engine refused').toBe(
      'ask'
    );
  });

  it('keeps the old meaning against a main that answers nothing', async () => {
    // An older main returns void from this channel. Treating that as a
    // refusal would freeze the mode on every such build.
    api(() => undefined);
    expect(await usePermissions.getState().setMode('plan')).toBe('plan');
    expect(usePermissions.getState().mode).toBe('plan');
  });

  it('remembers nothing to restore when plan mode was refused', async () => {
    // `exitPlanMode` restores `modeBeforePlan`. Remembering a mode the
    // session never left would push it there on exit — a mode change out of
    // a refusal.
    api(() => 'ask');
    const actual = await usePermissions.getState().enterPlanMode();
    expect(actual).toBe('ask');
    expect(usePermissions.getState().modeBeforePlan).toBeNull();
  });

  it('still remembers where to return from a plan that took', async () => {
    api((m) => m);
    usePermissions.setState({ mode: 'accept-edits' });
    await usePermissions.getState().enterPlanMode();
    expect(usePermissions.getState().modeBeforePlan).toBe('accept-edits');
  });
});
