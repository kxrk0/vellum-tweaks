import { useState } from 'react';
import { Loader2, Info, Lock, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from './ui/Switch';
import { HintTip } from './ui/Tooltip';
import { cn } from '@renderer/lib/cn';
import type { TweakState } from '@renderer/stores/tweaks';
import { useAccount } from '@renderer/stores/account';

interface Props {
  state: TweakState;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
}

const riskMeta = {
  safe: {
    label: 'Güvenli',
    dot: 'rgba(110,166,113,0.85)',
    color: 'var(--success)'
  },
  moderate: {
    label: 'Orta',
    dot: 'rgba(212,160,91,0.85)',
    color: 'var(--warning)'
  },
  advanced: {
    label: 'İleri',
    dot: 'rgba(201,87,87,0.85)',
    color: 'var(--danger)'
  }
} as const;

export function TweakCard({ state, onToggle, disabled, disabledReason }: Props) {
  const [busy, setBusy] = useState(false);
  const account = useAccount((s) => s.account);
  const openLoginModal = useAccount((s) => s.openModal);
  const checked = state.applied;
  const risk = riskMeta[state.risk];

  const requiresPremium = state.tier === 'premium';
  const userTier = account?.license.tier ?? 'free';
  const isLocked = requiresPremium && userTier !== 'premium';

  const handle = async (next: boolean) => {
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
      await onToggle(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn(
        'vlm-bevel aurora-card-interactive group relative flex h-full flex-col overflow-hidden rounded-2xl border p-5',
        'border-border-subtle hover:border-border-default',
        'bg-[linear-gradient(180deg,rgba(26, 26, 26, 0.5)_0%,rgba(16, 16, 16, 1)_100%)]',
        checked && 'border-[rgba(255, 255, 255, 0.4)] shadow-glow-mauve',
        disabled && 'opacity-60'
      )}
    >
      {/* Top accent strip — only visible when checked, sits flush at the top edge */}
      {checked && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
          }}
        />
      )}

      {/* Ambient corner glow when active */}
      {checked && (
        <div
          className="pointer-events-none absolute inset-0 opacity-50"
          style={{
            background:
              'radial-gradient(ellipse 80% 60% at 100% 0%, rgba(255, 255, 255, 0.07) 0%, transparent 55%), radial-gradient(ellipse 80% 60% at 0% 100%, rgba(255, 255, 255, 0.06) 0%, transparent 55%)'
          }}
        />
      )}

      <div className="relative mb-2.5 flex items-start justify-between gap-2">
        <h3 className="font-display text-[15px] font-semibold leading-tight tracking-tight text-text-primary">
          {state.name}
        </h3>
        <div className="flex items-center gap-1.5">
          {requiresPremium && (
            <HintTip
              content={
                isLocked
                  ? 'Premium gerektirir. Hesabını bağla veya yükselt.'
                  : 'Premium özellik — hesabında aktif.'
              }
            >
              <span
                className={cn(
                  'inline-flex h-[20px] items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold uppercase tracking-wide',
                  isLocked
                    ? 'border border-[rgba(255, 255, 255, 0.4)] text-[#d4d4d4]'
                    : 'text-white'
                )}
                style={
                  !isLocked
                    ? {
                        background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.6), rgba(255, 255, 255, 0.6))',
                        border: '1px solid rgba(255, 255, 255, 0.5)'
                      }
                    : { background: 'rgba(255, 255, 255, 0.08)' }
                }
              >
                <Sparkles className="h-2.5 w-2.5" />
                Premium
              </span>
            </HintTip>
          )}
          <HintTip content={state.description}>
            <button
              aria-label="Detay"
              className="text-text-muted hover:text-text-secondary"
            >
              <Info className="h-4 w-4" />
            </button>
          </HintTip>
        </div>
      </div>

      <p className="relative mb-5 flex-1 text-[13px] leading-relaxed text-text-secondary">
        {state.description}
      </p>

      <div className="relative flex items-center justify-between gap-2">
        {/* Editorial risk pill — typographic, mono caps with a tinted dot */}
        <div
          className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em]"
          style={{ color: risk.color }}
        >
          <span
            aria-hidden
            className="h-[7px] w-[7px] shrink-0 rounded-full"
            style={{
              background: risk.dot,
              boxShadow: `0 0 6px ${risk.dot}`
            }}
          />
          {risk.label}
        </div>

        <div className="flex items-center gap-2.5">
          {disabled && disabledReason && (
            <span className="text-[10.5px] text-text-tertiary">{disabledReason}</span>
          )}
          {isLocked && !disabled && (
            <button
              type="button"
              onClick={() => void handle(true)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-[rgba(255, 255, 255, 0.4)] bg-[rgba(255, 255, 255, 0.08)] px-2 text-[10.5px] font-semibold text-[#d4d4d4] hover:bg-[rgba(255, 255, 255, 0.16)]"
              aria-label="Premium gerektirir"
            >
              <Lock className="h-3 w-3" />
              Kilitli
            </button>
          )}
          {!isLocked &&
            (busy ? (
              <Loader2 className="h-4 w-4 animate-spin text-accent-soft" />
            ) : (
              <Switch
                checked={checked}
                onCheckedChange={handle}
                disabled={disabled || busy}
                aria-label={state.name}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
