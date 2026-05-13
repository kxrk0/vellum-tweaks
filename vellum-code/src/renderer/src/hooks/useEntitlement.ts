import type { Entitlement } from '@shared/types';
import { useLicenseStore } from '@/stores/license';

/** Returns true when the current license tier grants the given entitlement. */
export function useEntitlement(entitlement: Entitlement): boolean {
  return useLicenseStore((s) => s.hasEntitlement(entitlement));
}
