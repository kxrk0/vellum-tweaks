import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Settings } from './Settings';

/**
 * Settings opens. A crash anywhere in the shell showed as an empty
 * backdrop on 2026-09-06; this renders the modal with the host stubbed and
 * asserts the rail and the first section are on screen.
 */
beforeEach(() => {
  cleanup();
  const never = new Promise<never>(() => {});
  const api = new Proxy(
    {},
    {
      get: () =>
        new Proxy(() => never, {
          get: () => () => never,
          apply: () => never,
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
