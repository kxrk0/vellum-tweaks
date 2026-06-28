import { useOrgPolicy } from '@/stores/orgPolicy';
import type { OrgPolicyLock } from '@shared/types';

/**
 * Returns the active OrgPolicyLock for the given UI field, or null when the
 * field is not locked by an org policy. Use this to disable controls and show
 * a reason tooltip.
 *
 * Integration points that still need wiring (files may not exist yet):
 *   - PermissionModePill: field='permissionMode'
 *     -> disable the dropdown, show lock reason in tooltip
 *   - PrivacySection (localOnly toggle): field='localOnly'
 *     -> force toggle on, disable it, show lock reason
 *   - PrivacySection (redactSecrets toggle): field='redactSecrets'
 *     -> force toggle on, disable it, show lock reason
 *   - MarketplaceBrowser (Install buttons): field='pluginInstall'
 *     -> replace Install buttons with disabled + tooltip
 *   - PluginManagerSection ("Install from folder"): field='pluginInstall'
 *     -> disable the button, show tooltip
 */
export function useOrgLock(field: string): OrgPolicyLock | null {
  return useOrgPolicy((s) => s.policy.locks.find((l) => l.field === field) ?? null);
}
