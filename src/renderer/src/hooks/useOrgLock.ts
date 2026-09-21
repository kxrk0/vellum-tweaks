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
 * `permissionMode` is answered a different way, because that setting has no
 * row: it is changed by `/plan` and by the plan-review card, not by a switch.
 * `IPC.Permissions.SetMode` answers with the mode now IN FORCE — the engine
 * ignores the request under a lock — so the store adopts the truth and
 * `/plan` reports the refusal with this policy's own reason. Before that the
 * handler broadcast the REQUESTED mode, so the pill said `plan` while the
 * agent could still write.
 *
 * `pluginInstall` is wired at both ends since 2026-09-21: MAIN refuses
 * `Plugins.Install` and `Marketplace.Install` under the policy — the folder /
 * zip route had never checked it, which is the one that works — and the
 * Install controls in PluginManagerSection and every MarketplaceBrowser card
 * are disabled and carry the reason.
 *
 * `telemetry` is wired since 2026-09-21: PrivacySection's row carries it,
 * `applyOrgPolicy` forces `blockTelemetry` on, and the auto-updater's
 * probe refuses with its own `blocked` state.
 *
 * Five of the seven lock fields are wired to a surface. `providerAllowlist`
 * and `modelAllowlist` are not — no picker carries a disabled state yet.
 * Their POLICY fields are enforced since 2026-09-21 (org/model-gate.ts,
 * at all four places a provider and model are chosen), so this is a
 * missing explanation rather than a missing gate.
 *
 * `disabledTools` and `disabledMcpServers` deliberately produce no lock:
 * there is no control to grey out, because the enforcement is the tool
 * not being in the list (agent/org-tools.ts, since 2026-09-21).
 */
export function useOrgLock(field: string): OrgPolicyLock | null {
  return useOrgPolicy((s) => s.policy.locks.find((l) => l.field === field) ?? null);
}
