import { useState } from 'react';
import { X, Bot, Map, Eye, ShoppingBag, Lock } from 'lucide-react';
import { useLicenseStore } from '@/stores/license';
import { t, type TranslationKey } from '@/i18n';
import { SITE_URL } from '@shared/brand';

interface Props {
  onClose: () => void;
  /** When true the token input form is shown immediately. */
  activateMode?: boolean;
}

interface FeatureCard {
  icon: React.ElementType;
  label: TranslationKey;
  desc: TranslationKey;
}

const FEATURES: FeatureCard[] = [
  { icon: Bot,         label: 'upgrade.f1', desc: 'upgrade.f1Desc' },
  { icon: Map,         label: 'upgrade.f2', desc: 'upgrade.f2Desc' },
  { icon: Eye,         label: 'upgrade.f3', desc: 'upgrade.f3Desc' },
  { icon: ShoppingBag, label: 'upgrade.f4', desc: 'upgrade.f4Desc' },
];

export function UpgradeModal({ onClose, activateMode = false }: Props): React.ReactElement {
  const [showForm, setShowForm] = useState(activateMode);
  const [token, setToken] = useState('');
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activate = useLicenseStore((s) => s.activate);

  const handleActivate = async (): Promise<void> => {
    const trimmed = token.trim();
    if (!trimmed) return;
    setActivating(true);
    setError(null);
    const result = await activate(trimmed);
    setActivating(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error ?? t('upgrade.activationFailed'));
    }
  };

  const handleGetPro = (): void => {
    if (typeof window !== 'undefined' && window.api?.license) {
      // No direct shell.openExternal in renderer — use window.open as fallback
    }
    window.open(`${SITE_URL}/pro`, '_blank');
  };

  return (
    <div
      className="vlm-upgrade-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('upgrade.aria')}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="vlm-upgrade-panel">
        {/* Close */}
        <button
          type="button"
          className="vlm-upgrade-close"
          onClick={onClose}
          aria-label={t('common.close')}
        >
          <X className="h-4 w-4" />
        </button>

        {/* Hero */}
        <div className="vlm-upgrade-hero">
          <p className="vlm-upgrade-eyebrow">Vellum Pro</p>
          <h1 className="vlm-upgrade-title">{t('upgrade.title')}</h1>
          <p className="vlm-upgrade-subtitle">
            {t('upgrade.subtitle')}
          </p>
        </div>

        {/* Feature grid */}
        <div className="vlm-upgrade-grid">
          {FEATURES.map(({ icon: Icon, label, desc }) => (
            <div key={label} className="vlm-upgrade-card">
              <div className="vlm-upgrade-card-icon">
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <div className="vlm-upgrade-card-label">{t(label)}</div>
                <div className="vlm-upgrade-card-desc">{t(desc)}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Actions / activate form */}
        {!showForm ? (
          <div className="vlm-upgrade-actions">
            <button
              type="button"
              className="vlm-upgrade-btn-primary"
              onClick={handleGetPro}
            >
              {t('upgrade.getPro')}
            </button>
            <button
              type="button"
              className="vlm-upgrade-btn-ghost"
              onClick={() => setShowForm(true)}
            >
              <Lock className="mr-1.5 h-3 w-3" />
              {t('account.activate')}
            </button>
          </div>
        ) : (
          <div className="vlm-upgrade-form">
            <label className="vlm-upgrade-form-label" htmlFor="vlm-license-token">
              {t('upgrade.tokenLabel')}
            </label>
            <textarea
              id="vlm-license-token"
              className="vlm-upgrade-form-textarea"
              placeholder={t('upgrade.tokenPlaceholder')}
              value={token}
              onChange={(e) => { setToken(e.target.value); setError(null); }}
              rows={4}
              spellCheck={false}
            />
            {error && <p className="vlm-upgrade-form-error">{error}</p>}
            <div className="vlm-upgrade-form-row">
              <button
                type="button"
                className="vlm-upgrade-btn-ghost"
                onClick={() => { setShowForm(false); setError(null); setToken(''); }}
              >
                {t('onb.back')}
              </button>
              <button
                type="button"
                className="vlm-upgrade-btn-primary"
                onClick={handleActivate}
                disabled={activating || !token.trim()}
              >
                {activating ? t('upgrade.activating') : t('upgrade.activate')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
