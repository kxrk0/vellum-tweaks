import { Lock } from 'lucide-react';
import type { Entitlement } from '@shared/types';
import { useEntitlement } from '@/hooks/useEntitlement';
import { useUpgrade } from '@/lib/upgrade-context';

interface Props {
  entitlement: Entitlement;
  children: React.ReactNode;
  /** Label for the lock chip when the entitlement is absent. */
  fallbackLabel?: string;
}

/**
 * Renders children when the current tier has the entitlement.
 * Otherwise renders a clickable lock chip that opens the UpgradeModal.
 */
export function PremiumLock({ entitlement, children, fallbackLabel }: Props): React.ReactElement {
  const has = useEntitlement(entitlement);
  const { openUpgrade } = useUpgrade();

  if (has) return <>{children}</>;

  return (
    <button type="button" className="vlm-premium-lock" onClick={openUpgrade}>
      <Lock className="h-3.5 w-3.5 shrink-0" />
      <span>{fallbackLabel ?? 'Pro feature'}</span>
    </button>
  );
}
