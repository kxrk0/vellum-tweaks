import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Settings, SettingsContent, ALL_SECTION_IDS } from './Settings';

/**
 * Settings opens. A crash anywhere in the shell showed as an empty
 * backdrop on 2026-09-06; this renders the modal with the host stubbed and
 * asserts the rail and the first section are on screen.
 */
beforeEach(() => {
  cleanup();
  // Every host call answers with something that is both a promise that
  // never settles (so `await` waits forever, as a stub should) and a
  // function (so a subscription's unsubscribe can be called on unmount).
  const pending: unknown = Object.assign(() => {}, {
    then: () => pending,
    catch: () => pending,
    finally: () => pending,
  });
  const api = new Proxy(
    {},
    {
      get: () =>
        new Proxy(() => pending, {
          get: () => () => pending,
          apply: () => pending,
        }),
    }
  );
  (window as unknown as { api: unknown }).api = api;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Settings', () => {
  it('renders the shell with its rail and content', () => {
    render(<Settings onClose={() => {}} />);
    expect(screen.getByLabelText('Close settings')).toBeTruthy();
    expect(screen.getByRole('navigation')).toBeTruthy();
    expect(screen.getAllByText('General').length).toBeGreaterThan(0);
  });
});

describe('every settings section', () => {
  for (const id of ALL_SECTION_IDS) {
    it(`renders ${id} without throwing`, () => {
      render(<SettingsContent initialTab={id} />);
      expect(screen.getByRole('navigation')).toBeTruthy();
    });
  }
});
