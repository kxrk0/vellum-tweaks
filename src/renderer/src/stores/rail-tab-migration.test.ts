import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Retiring a rail tab is a migration, not a deletion.
 *
 * The rail's tab is persisted to localStorage, so anyone whose last session
 * ended on `browser` reopens into a rail rendering nothing at all — the tab
 * strip has no such button to un-press and the body matches no branch. The
 * merge into `preview` has to carry those users across.
 */
describe('rail tab persistence across a retired tab', () => {
  const RAIL_LS = 'vlm-rail';

  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  async function loadStore() {
    return (await import('./layout')).useLayout;
  }

  it('opens a session that ended on the retired browser tab into its replacement', async () => {
    localStorage.setItem(RAIL_LS, JSON.stringify({ open: true, tab: 'browser' }));
    const useLayout = await loadStore();
    expect(useLayout.getState().railTab).toBe('preview');
    expect(useLayout.getState().railOpen).toBe(true);
  });

  it('carries a session that ended on the retired files tab to changes', async () => {
    localStorage.setItem(RAIL_LS, JSON.stringify({ open: true, tab: 'files' }));
    const useLayout = await loadStore();
    expect(useLayout.getState().railTab).toBe('git');
  });

  it('leaves a live tab alone', async () => {
    localStorage.setItem(RAIL_LS, JSON.stringify({ open: true, tab: 'terminal' }));
    const useLayout = await loadStore();
    expect(useLayout.getState().railTab).toBe('terminal');
  });

  it('falls back to git with nothing stored', async () => {
    const useLayout = await loadStore();
    expect(useLayout.getState().railTab).toBe('git');
    expect(useLayout.getState().railOpen).toBe(false);
  });

  it('survives a corrupt entry rather than throwing on boot', async () => {
    localStorage.setItem(RAIL_LS, 'not json');
    const useLayout = await loadStore();
    expect(useLayout.getState().railTab).toBe('git');
  });

  it('an unknown tab name does not crash the boot', async () => {
    // A tab from a future version, or a hand-edited entry.
    localStorage.setItem(RAIL_LS, JSON.stringify({ open: true, tab: 'holodeck' }));
    const useLayout = await loadStore();
    expect(typeof useLayout.getState().railTab).toBe('string');
  });
});
