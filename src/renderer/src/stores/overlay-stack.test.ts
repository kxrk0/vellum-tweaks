import { describe, it, expect, beforeEach } from 'vitest';
import { useOverlayStack, anyOverlayOpen } from './overlay-stack';

describe('overlay-stack', () => {
  beforeEach(() => {
    useOverlayStack.setState({ ids: new Set() });
  });

  it('anyOverlayOpen reflects registered overlays', () => {
    expect(anyOverlayOpen()).toBe(false);
    useOverlayStack.getState().register('diff-approval');
    expect(anyOverlayOpen()).toBe(true);
    useOverlayStack.getState().unregister('diff-approval');
    expect(anyOverlayOpen()).toBe(false);
  });

  it('tracks multiple overlays — open until the LAST one closes', () => {
    const { register, unregister } = useOverlayStack.getState();
    register('diff-approval');
    register('tool-approval');
    expect(anyOverlayOpen()).toBe(true);
    unregister('diff-approval');
    // tool-approval still open
    expect(anyOverlayOpen()).toBe(true);
    unregister('tool-approval');
    expect(anyOverlayOpen()).toBe(false);
  });

  it('register is idempotent and unregister of an unknown id is a no-op', () => {
    const { register, unregister } = useOverlayStack.getState();
    register('x');
    register('x');
    expect(useOverlayStack.getState().ids.size).toBe(1);
    unregister('not-there');
    expect(useOverlayStack.getState().ids.size).toBe(1);
    unregister('x');
    expect(anyOverlayOpen()).toBe(false);
  });
});
