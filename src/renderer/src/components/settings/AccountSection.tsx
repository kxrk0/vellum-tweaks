import { AlertTriangle } from 'lucide-react';
import { useLicenseStore } from '@/stores/license';
import { useUpgrade } from '@/lib/upgrade-context';
import { SettingsSection } from './SettingsSection';
import { t } from '@/i18n';

function TierBadge({ tier }: { tier: 'free' | 'pro' | 'team' }): React.ReactElement {
  if (tier === 'pro') {
    return (
      <span className="inline-flex h-5 items-center rounded border border-text-primary px-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-text-primary">
        PRO
      </span>
    );
  }
  if (tier === 'team') {
    return (
      <span className="inline-flex h-5 items-center rounded bg-text-primary px-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-bg-base">
        TEAM
      </span>
    );
  }
  return (
    <span className="inline-flex h-5 items-center rounded border border-border-default px-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-text-tertiary">
      FREE
    </span>
  );
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex items-center justify-between px-3 py-2.5">
      <span className="text-[12px] text-text-secondary">{label}</span>
      <span className="text-[12px] text-text-primary">{value}</span>
    </div>
  );
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function AccountSection(): React.ReactElement {
  const status = useLicenseStore((s) => s.status);
  const deactivate = useLicenseStore((s) => s.deactivate);
  const { openUpgrade } = useUpgrade();

  const { tier, payload, gracePeriod } = status;

  return (
    <SettingsSection
      title={t('account.title')}
      description={t('account.desc')}
    >
      <div className="space-y-4">
        {/* License info card */}
        <div className="vlm-surface-card divide-y divide-border-faint">
          <MetaRow label={t('account.plan')} value={<TierBadge tier={tier} />} />
          {payload && (
            <>
              <MetaRow label={t('account.email')} value={payload.email} />
              <MetaRow label={t('account.expires')} value={formatDate(payload.expiresAt)} />
              <MetaRow
                label={t('account.seatId')}
                value={
                  <span className="font-mono text-[11px] text-text-tertiary">{payload.seatId}</span>
                }
              />
            </>
          )}
        </div>

        {/* Grace period warning */}
        {gracePeriod && (
          <div className="flex items-start gap-2.5 rounded-md border border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] px-3 py-2.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--warning)]" />
            <p className="text-[12px] leading-relaxed text-[var(--warning)]">
              {t('account.grace')}
            </p>
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-2">
          <button
            type="button"
            className="vlm-upgrade-btn-primary"
            onClick={openUpgrade}
          >
            {payload ? t('account.activateNew') : t('account.activate')}
          </button>

          {payload && (
            <button
              type="button"
              className="vlm-upgrade-btn-ghost"
              onClick={() => void deactivate()}
            >
              {t('account.deactivate')}
            </button>
          )}
        </div>
      </div>
    </SettingsSection>
  );
}
