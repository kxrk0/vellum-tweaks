import { useOrgPolicy } from '@/stores/orgPolicy';
import type { OrgPolicyLock } from '@shared/types';

/**
 * Returns the active OrgPolicyLock for the given UI field, or null when the
 * field is not locked by an org policy. Use this to disable controls and show
 * a reason tooltip.
 *
 * Main enforces the policy either way — `PrivacyManager.get()` merges the
 * overrides over the saved settings and `PermissionEngine.setMode()` is a
 * no-op while a mode is locked — so this is not what makes the lock bite. It
 * is what stops a control moving and coming back with no explanation.
 *
 * Wired: PrivacySection's `localOnly` and `redactSecrets` toggles, through
 * `SettingsRow`'s `lock` prop, which disables the switch and prints the
 * reason (and the contact, when the policy names one).
 *
 * Still bare, and each needs its own control to grow a disabled state first:
 *   - PermissionModePill: field='permissionMode'
 *   - MarketplaceBrowser Install buttons / PluginManagerSection "Install from
 *     folder": field='pluginInstall'
 */
export function useOrgLock(field: string): OrgPolicyLock | null {
  return useOrgPolicy((s) => s.policy.locks.find((l) => l.field === field) ?? null);
}
