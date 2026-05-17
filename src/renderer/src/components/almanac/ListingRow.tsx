import { useState } from 'react';
import { Loader2, Lock, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from '@renderer/components/ui/Switch';
import { HintTip } from '@renderer/components/ui/Tooltip';
import { cn } from '@renderer/lib/cn';
import { useAccount } from '@renderer/stores/account';
import type { TweakState } from '@renderer/stores/tweaks';
import { IndexNumeral } from './IndexNumeral';

interface Props {
  index: number;
  state: TweakState;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
}

const RISK_META = {
  safe: { label: 'GÜVENLİ', color: 'var(--success)', dot: 'rgba(110,166,113,0.85)' },
  moderate: { label: 'ORTA',  color: 'var(--warning)', dot: 'rgba(212,160,91,0.85)' },
  advanced: { label: 'İLERİ', color: 'var(--danger)',  dot: 'rgba(201,87,87,0.85)' }
} as const;

/**
 * Almanac listing row — replaces the TweakCard grid layout.
 *
 *   № 04   Disable Telemetry                   ● GÜVENLİ   [○]
 *          Reduces background data collection.
 *
 * Hover reveals a hairline beneath the row that grows from center; the
 * index numeral subtly scales. Applied items get a 2px gradient indicator
 * strip on the left edge and a soft elevated background.
 */
export function ListingRow({ index, state, onToggle, disabled, disabledReason }: Props) {
  const [busy, setBusy] = useState(false);
  const account = useAccount((s) => s.account);
  const openLoginModal = useAccount((s) => s.openModal);

  const checked = state.applied;
  const risk = RISK_META[state.risk];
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
        'group relative grid items-center gap-5 px-5 py-4 transition-colors duration-200',
        'grid-cols-[44px_minmax(0,1fr)_auto]',
        checked
          ? 'bg-[rgba(255, 255, 255, 0.05)]'
          : 'hover:bg-[rgba(255, 255, 255, 0.04)]',
        disabled && 'opacity-60'
      )}
    >
      {/* Active indicator strip on the left edge */}
      {checked && (
        <span
          aria-hidden
          className="absolute inset-y-3 left-0 w-[2px] rounded-r-full"
          style={{
            background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
            boxShadow: '0 0 6px rgba(255, 255, 255, 0.5)'
          }}
        />
      )}

      {/* Hover hairline — grows from center */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-5 bottom-0 h-px origin-center scale-x-0 transition-transform duration-300 group-hover:scale-x-100"
        style={{
          background:
            'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.4), rgba(255, 255, 255, 0.4), transparent)'
        }}
      />

      {/* Index */}
      <div className="self-start pt-0.5 transition-transform duration-200 group-hover:scale-[1.06]">
        <IndexNumeral value={index} size="sm" />
      </div>

      {/* Body */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-[15px] font-semibold tracking-[-0.005em] text-text-primary">
            {state.name}
          </h3>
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
                  'inline-flex h-[18px] items-center gap-0.5 rounded px-1 font-mono text-[9px] font-bold uppercase tracking-[0.14em]',
                  isLocked ? 'text-[#d4d4d4]' : 'text-white'
                )}
                style={
                  !isLocked
                    ? {
                        background:
                          'linear-gradient(135deg, rgba(255, 255, 255, 0.6), rgba(255, 255, 255, 0.6))',
                        border: '1px solid rgba(255, 255, 255, 0.5)'
                      }
                    : {
                        background: 'rgba(255, 255, 255, 0.08)',
                        border: '1px solid rgba(255, 255, 255, 0.4)'
                      }
                }
              >
                <Sparkles className="h-2.5 w-2.5" />
                Premium
              </span>
            </HintTip>
          )}
        </div>
        <p className="mt-1 text-[12.5px] leading-[1.55] text-text-secondary">
          {state.description}
        </p>
        {disabled && disabledReason && (
          <p className="mt-1 text-[11px] italic text-text-tertiary">
            {disabledReason}
          </p>
        )}
      </div>

      {/* Right control cluster */}
      <div className="flex items-center gap-4">
        {/* Risk pill */}
        <div
          className="flex items-center gap-1.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.18em]"
          style={{ color: risk.color }}
        >
          <span
            aria-hidden
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: risk.dot, boxShadow: `0 0 6px ${risk.dot}` }}
          />
          {risk.label}
        </div>

        {/* Action — switch or lock */}
        {isLocked && !disabled ? (
          <button
            type="button"
            onClick={() => void handle(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[rgba(255, 255, 255, 0.4)] bg-[rgba(255, 255, 255, 0.08)] px-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#d4d4d4] hover:bg-[rgba(255, 255, 255, 0.16)]"
          >
            <Lock className="h-3 w-3" />
            Kilitli
          </button>
        ) : busy ? (
          <Loader2 className="h-4 w-4 animate-spin text-accent-soft" />
        ) : (
          <Switch
            checked={checked}
            onCheckedChange={handle}
            disabled={disabled || busy}
            aria-label={state.name}
          />
        )}
      </div>
    </div>
  );
}
