import { t } from '@/i18n';

interface Props {
  title: string;
  description?: string;
  onRestoreDefaults?: () => void;
  children: React.ReactNode;
}

export function SettingsSection({ title, description, onRestoreDefaults, children }: Props) {
  return (
    <section>
      <div className="vlm-settings-section-head">
        <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">{title}</h2>
        {description && (
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">{description}</p>
        )}
      </div>

      <div>{children}</div>

      {onRestoreDefaults && (
        <div className="vlm-settings-section-foot mt-8 border-t border-border-faint pt-5">
          <button
            type="button"
            onClick={onRestoreDefaults}
            className="vlm-settings-restore-btn"
          >
            {t('settings.restoreDefaults')}
          </button>
        </div>
      )}
    </section>
  );
}
