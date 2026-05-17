import { useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Lock,
  RotateCcw,
  Sparkles,
  Zap
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogTitle
} from '@renderer/components/ui/Dialog';
import { Button } from '@renderer/components/ui/Button';
import { cn } from '@renderer/lib/cn';
import { useAccount } from '@renderer/stores/account';
import type { TweakState } from '@renderer/stores/tweaks';
import type { RiskLevel } from '@shared/types';

interface Props {
  state: TweakState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
}

const RISK_META: Record<
  RiskLevel,
  { label: string; explain: string; color: string; bg: string }
> = {
  safe: {
    label: 'GÜVENLİ',
    explain:
      'Belgeli, geri alınabilir. Bu Windows kurulumunda bilinen yan etki yok.',
    color: 'var(--success)',
    bg: 'rgba(110,166,113,0.1)'
  },
  moderate: {
    label: 'ORTA',
    explain:
      'Bilinen trade-off var (uyarı kutusunda detayı). Apply öncesi okuduğundan emin ol.',
    color: 'var(--warning)',
    bg: 'rgba(212,160,91,0.1)'
  },
  advanced: {
    label: 'İLERİ',
    explain:
      'Sistem-seviyesi değişiklik. Yanlış sistemde uygulamak performans kaybı veya stabilite sorunlarına yol açabilir.',
    color: 'var(--danger)',
    bg: 'rgba(201,87,87,0.1)'
  }
};

const CATEGORY_LABEL: Record<string, string> = {
  gaming: 'Oyun',
  network: 'Ağ',
  system: 'Sistem',
  privacy: 'Gizlilik',
  hardware: 'Donanım',
  cleanup: 'Temizlik',
  services: 'Servisler',
  startup: 'Başlangıç'
};

/**
 * Detail dialog for a single tweak. Opens when the user clicks anywhere
 * on a TweakCard outside the switch + lock button. Surfaces:
 *
 *   - Full description (no line clamp)
 *   - Risk + what that risk *means* in plain Turkish
 *   - Warning text in a red callout when present
 *   - Geri alınabilir / Yeniden başlat / Kategori — quick facts grid
 *   - Reference link (Microsoft Learn / vendor KB) when present
 *   - Apply / Revert / Premium-lock CTA at the bottom
 *
 * The action button mirrors what the card switch would do; either way
 * applies/reverts the tweak and closes the dialog on success.
 */
export function TweakDetailModal({
  state,
  open,
  onOpenChange,
  onToggle,
  disabled,
  disabledReason
}: Props) {
  const [busy, setBusy] = useState(false);
  const account = useAccount((s) => s.account);
  const openLoginModal = useAccount((s) => s.openModal);
  const requiresPremium = state.tier === 'premium';
  const userTier = account?.license.tier ?? 'free';
  const isLocked = requiresPremium && userTier !== 'premium';

  const risk = RISK_META[state.risk];
  const isApplied = state.applied;

  const handleAction = async () => {
    if (busy || disabled) return;
    if (isLocked) {
      if (!account) {
        toast.message('Bu özellik Premium gerektirir', {
          description: 'Hesabınla bağlan, Premium aldıysan otomatik açılır.',
          action: {
            label: 'Giriş yap',
            onClick: () => {
              openLoginModal();
              void window.api.account.startLogin();
            }
          }
        });
      } else {
        toast.message('Premium özellik', {
          description: 'Bu tweak yalnızca Premium kullanıcılar içindir.',
          action: {
            label: 'Yükselt',
            onClick: () => window.open('https://vellumtweaks.com/pricing', '_blank')
          }
        });
      }
      return;
    }
    setBusy(true);
    try {
      await onToggle(!isApplied);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        {/* Header — risk pill, name */}
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex h-5 items-center gap-1.5 rounded-md border px-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.16em]"
                style={{
                  color: risk.color,
                  background: risk.bg,
                  borderColor: risk.color
                }}
              >
                <span
                  aria-hidden
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: risk.color, boxShadow: `0 0 5px ${risk.color}` }}
                />
                {risk.label}
              </span>
              {state.verdict === 'recommended' && !isApplied && (
                <span
                  className="inline-flex h-5 items-center gap-1 rounded-md px-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] tabular-nums"
                  style={{
                    background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                    color: '#0a0a0a',
                    boxShadow:
                      '0 2px 6px -2px rgba(255,255,255,0.4), inset 0 0 0 1px rgba(255,255,255,0.55)'
                  }}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  Önerilir
                </span>
              )}
              {isApplied && (
                <span
                  className="inline-flex h-5 items-center gap-1 rounded-md border px-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
                  style={{
                    color: 'var(--success)',
                    borderColor: 'rgba(110,166,113,0.4)',
                    background: 'rgba(110,166,113,0.1)'
                  }}
                >
                  Aktif
                </span>
              )}
            </div>
            <DialogTitle className="mt-2 font-display text-[20px] leading-tight tracking-[-0.015em]">
              {state.name}
            </DialogTitle>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-text-muted">
              {state.id}
            </p>
          </div>
        </div>

        {/* Description — full, no clamp */}
        <p className="text-[13px] leading-[1.6] text-text-secondary">
          {state.description}
        </p>

        {/* Risk explainer */}
        <div
          className="mt-4 rounded-lg border p-3 text-[12px] leading-[1.55]"
          style={{
            borderColor: risk.color,
            background: risk.bg,
            color: 'var(--text-secondary)'
          }}
        >
          <div
            className="mb-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.18em]"
            style={{ color: risk.color }}
          >
            {risk.label} ne demek?
          </div>
          {risk.explain}
        </div>

        {/* Warning callout — amber (semantic "warning") rather than red
            (which we reserve for errors). Stays consistent with the
            warning chip on the card grid. */}
        {state.warning && (
          <div
            className="mt-3 flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[12px] leading-[1.55]"
            style={{
              borderColor: 'rgba(245,166,35,0.4)',
              background: 'rgba(245,166,35,0.06)',
              color: 'var(--text-secondary)'
            }}
          >
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--warning)' }}
            />
            <div>
              <div className="mb-0.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.18em] text-[var(--warning)]">
                Uyarı
              </div>
              {state.warning}
            </div>
          </div>
        )}

        {/* Quick facts */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Fact
            label="Kategori"
            value={CATEGORY_LABEL[state.category] ?? state.category}
          />
          <Fact
            label="Restart"
            value={state.requiresRestart ? 'Gerekli' : 'Gerekmez'}
            attention={state.requiresRestart}
          />
          <Fact
            label="Geri alınabilir"
            value={state.reversible ? 'Evet' : 'Hayır'}
          />
          <Fact
            label="Subkategori"
            value={state.subcategory ?? '—'}
          />
        </div>

        {/* Reference link */}
        {state.reference && (
          <a
            href={state.reference}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary hover:text-accent-soft"
          >
            <ExternalLink className="h-3 w-3" />
            Referans dokümantasyon
          </a>
        )}

        {/* Disabled reason */}
        {disabled && disabledReason && (
          <div className="mt-3 rounded-lg border border-dashed border-border-subtle px-3 py-2 text-[11.5px] italic text-text-tertiary">
            {disabledReason}
          </div>
        )}

        {/* Footer */}
        <div className="mt-6 flex items-center justify-between gap-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Kapat
          </Button>
          <Button
            variant={isApplied ? 'ghost' : 'primary'}
            onClick={handleAction}
            disabled={busy || disabled}
            className={cn(
              isLocked &&
                'border border-[rgba(255, 255, 255, 0.4)] bg-[rgba(255, 255, 255, 0.08)] text-[#d4d4d4]'
            )}
          >
            {busy ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Çalışıyor…
              </>
            ) : isLocked ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                Kilitli (Premium)
              </>
            ) : isApplied ? (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                Geri al
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5" />
                Uygula
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Fact({
  label,
  value,
  attention
}: {
  label: string;
  value: string;
  attention?: boolean;
}) {
  return (
    <div
      className="rounded-lg border px-2.5 py-2"
      style={{
        borderColor: 'var(--border-subtle)',
        background: 'rgba(16, 16, 16, 0.5)'
      }}
    >
      <div className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {label}
      </div>
      <div
        className={cn(
          'mt-1 truncate text-[12px]',
          attention ? 'text-[var(--gold-soft)]' : 'text-text-primary'
        )}
      >
        {value}
      </div>
    </div>
  );
}
