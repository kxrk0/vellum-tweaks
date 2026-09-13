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
      {/* The tab's name, not a masthead. It was 22px over a paragraph, so
          every tab opened on a title card before a single setting appeared —
          and the paragraph said what the panels below now each say for
          themselves. */}
      <div className="vlm-settings-section-head">
        <h2 className="text-[17px] font-medium tracking-[-0.015em] text-text-primary">{title}</h2>
        {description && (
          <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">{description}</p>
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
