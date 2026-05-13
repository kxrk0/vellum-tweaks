import { useState } from 'react';
import { X, Bot, Map, Eye, ShoppingBag, Lock } from 'lucide-react';
import { useLicenseStore } from '@/stores/license';

interface Props {
  onClose: () => void;
  /** When true the token input form is shown immediately. */
  activateMode?: boolean;
}

interface FeatureCard {
  icon: React.ElementType;
  label: string;
  desc: string;
}

const FEATURES: FeatureCard[] = [
  { icon: Bot,         label: 'Background Agents', desc: 'Spawn parallel AI agents on isolated worktrees.' },
  { icon: Map,         label: 'Codebase Map',       desc: 'Visual import graph with cluster intelligence.' },
  { icon: Eye,         label: 'AI Reviewer',        desc: 'Automated PR review with inline suggestions.' },
  { icon: ShoppingBag, label: 'Skills Marketplace', desc: 'One-click install of community skill packs.' },
];

export function UpgradeModal({ onClose, activateMode = false }: Props): React.ReactElement {
  const [showForm, setShowForm] = useState(activateMode);
  const [token, setToken] = useState('');
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activate = useLicenseStore((s) => s.activate);

  const handleActivate = async (): Promise<void> => {
    const t = token.trim();
    if (!t) return;
    setActivating(true);
    setError(null);
    const result = await activate(t);
    setActivating(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error ?? 'Activation failed.');
    }
  };

  const handleGetPro = (): void => {
    if (typeof window !== 'undefined' && window.api?.license) {
      // No direct shell.openExternal in renderer — use window.open as fallback
    }
    window.open('https://vellum.dev/pro', '_blank');
  };

  return (
    <div
      className="vlm-upgrade-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade to Vellum Pro"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="vlm-upgrade-panel">
        {/* Close */}
        <button
          type="button"
          className="vlm-upgrade-close"
          onClick={onClose}
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Hero */}
        <div className="vlm-upgrade-hero">
          <p className="vlm-upgrade-eyebrow">Vellum Pro</p>
          <h1 className="vlm-upgrade-title">Unlock the full IDE.</h1>
          <p className="vlm-upgrade-subtitle">
            Background agents, AI reviewer, codebase map, and more —
            everything you need to ship faster without leaving the editor.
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
                <div className="vlm-upgrade-card-label">{label}</div>
                <div className="vlm-upgrade-card-desc">{desc}</div>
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
              Get Pro
            </button>
            <button
              type="button"
              className="vlm-upgrade-btn-ghost"
              onClick={() => setShowForm(true)}
            >
              <Lock className="mr-1.5 h-3 w-3" />
              Activate License
            </button>
          </div>
        ) : (
          <div className="vlm-upgrade-form">
            <label className="vlm-upgrade-form-label" htmlFor="vlm-license-token">
              License Token
            </label>
            <textarea
              id="vlm-license-token"
              className="vlm-upgrade-form-textarea"
              placeholder="Paste your base64 license token here…"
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
                Back
              </button>
              <button
                type="button"
                className="vlm-upgrade-btn-primary"
                onClick={handleActivate}
                disabled={activating || !token.trim()}
              >
                {activating ? 'Activating…' : 'Activate'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
