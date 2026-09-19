import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SettingsRow, Toggle } from './SettingsRow';

/**
 * A control an org policy has locked says so, instead of snapping back.
 *
 * Main enforces the policy properly: `PrivacyManager.get()` merges the
 * overrides over the user's settings, so a forced `localOnly` is forced
 * whatever the toggle is clicked to, and `PermissionEngine.setMode()` is a
 * no-op while a mode is locked. The renderer reads the merged value, so it
 * never showed a wrong state.
 *
 * What it did was accept the click, save a setting that could not take effect,
 * and re-render with the forced value — a toggle that moves and comes back
 * with no explanation. `useOrgLock` was written for exactly this, with the
 * integration points listed in its own doc comment, and nothing called it.
 */

afterEach(cleanup);

describe('a locked control', () => {
  it('does not accept a click', () => {
    let changed = 0;
    const { getByRole } = render(
      <Toggle checked onChange={() => changed++} lock={{ field: 'localOnly', reason: 'Set by your organisation' }} />
    );
    fireEvent.click(getByRole('switch'));
    expect(changed).toBe(0);
  });

  it('tells assistive technology it is disabled, not merely unresponsive', () => {
    const { getByRole } = render(
      <Toggle checked onChange={() => {}} lock={{ field: 'localOnly', reason: 'Policy' }} />
    );
    expect(getByRole('switch')).toBeDisabled();
  });

  it('still reports the value it is locked to', () => {
    const { getByRole } = render(
      <Toggle checked onChange={() => {}} lock={{ field: 'localOnly', reason: 'Policy' }} />
    );
    expect(getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('shows the reason the row is locked', () => {
    const { getByText } = render(
      <SettingsRow
        variant="toggle"
        label="Local only"
        checked
        onChange={() => {}}
        lock={{ field: 'localOnly', reason: 'Required by Acme security policy' }}
      />
    );
    expect(getByText(/Required by Acme security policy/)).toBeTruthy();
  });

  it('disables the switch the row renders, not only the text beside it', () => {
    const { getByRole } = render(
      <SettingsRow
        variant="toggle"
        label="Local only"
        checked
        onChange={() => {}}
        lock={{ field: 'localOnly', reason: 'Policy' }}
      />
    );
    expect(getByRole('switch')).toBeDisabled();
  });

  it('names who to ask when the policy says', () => {
    const { getByText } = render(
      <SettingsRow
        variant="toggle"
        label="Local only"
        checked
        onChange={() => {}}
        lock={{ field: 'localOnly', reason: 'Policy', contact: 'it@acme.test' }}
      />
    );
    expect(getByText(/it@acme.test/)).toBeTruthy();
  });

  it('leaves an unlocked control exactly as it was', () => {
    let changed = 0;
    const { getByRole } = render(<Toggle checked={false} onChange={() => changed++} />);
    const sw = getByRole('switch');
    expect(sw).not.toBeDisabled();
    fireEvent.click(sw);
    expect(changed).toBe(1);
  });
});

describe('the panels that carry a locked field', () => {
  /**
   * The other half, and the one this session keeps learning: a rule can be
   * right and reach nobody. `useOrgLock` shipped with its integration points
   * listed in a doc comment and no caller, so the lock existed and locked
   * nothing.
   */
  const read = (p: string): string =>
    readFileSync(join(process.cwd(), 'src', 'renderer', 'src', p), 'utf8');

  it('privacy asks for both locks it can be given', () => {
    const src = read('components/settings/PrivacySection.tsx');
    expect(src).toContain("useOrgLock('localOnly')");
    expect(src).toContain("useOrgLock('redactSecrets')");
  });

  it('and hands them to the rows, not just to a variable', () => {
    const src = read('components/settings/PrivacySection.tsx');
    expect(src).toContain('lock={localOnlyLock}');
    expect(src).toContain('lock={redactLock}');
  });
});
