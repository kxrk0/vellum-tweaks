import { useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  Cpu,
  Eye,
  Gamepad2,
  HardDrive,
  Layers,
  Loader2,
  Lock,
  MemoryStick,
  Network,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Star,
  Wrench,
  Zap
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { toast } from 'sonner';
import { Switch } from '@renderer/components/ui/Switch';
import { HintTip } from '@renderer/components/ui/Tooltip';
import { TweakDetailModal } from './TweakDetailModal';
import { cn } from '@renderer/lib/cn';
import { useAccount } from '@renderer/stores/account';
import type { TweakState } from '@renderer/stores/tweaks';
import type { RiskLevel } from '@shared/types';

interface Props {
  state: TweakState;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
}

const RISK_META: Record<
  RiskLevel,
  { label: string; color: string; dot: string }
> = {
  safe: {
    label: 'GÜVENLİ',
    color: 'var(--success)',
    dot: 'rgba(110,166,113,0.85)'
  },
  moderate: {
    label: 'ORTA',
    color: 'var(--warning)',
    dot: 'rgba(212,160,91,0.85)'
  },
  advanced: {
    label: 'İLERİ',
    color: 'var(--danger)',
    dot: 'rgba(201,87,87,0.85)'
  }
};

/**
 * Pick a card icon from the tweak id. Specific icons for recognisable
 * subsystems, category-level fallback otherwise.
 */
function pickIcon(id: string, category: string): ComponentType<SVGProps<SVGSVGElement>> {
  if (id.includes('mouse') || id.includes('keyboard') || id.includes('peripherals')) return Wrench;
  if (id.includes('gpu') || id.includes('nvidia')) return Zap;
  if (id.includes('cpu') || id.includes('priority') || id.includes('throttle')) return Cpu;
  if (id.includes('ram') || id.includes('memory') || id.includes('paging')) return MemoryStick;
  if (id.includes('storage') || id.includes('defrag') || id.includes('disk')) return HardDrive;
  if (id.includes('network') || id.includes('tcp') || id.includes('dns') || id.includes('ipv6')) return Network;
  if (id.includes('telemetry') || id.includes('privacy')) return ShieldCheck;
  if (id.includes('visual') || id.includes('animation')) return Eye;
  if (id.includes('gaming') || id.includes('game')) return Gamepad2;
  if (id.includes('service') || id.includes('startup')) return SettingsIcon;
  if (category === 'gaming') return Gamepad2;
  if (category === 'network') return Network;
  if (category === 'system') return SettingsIcon;
  if (category === 'privacy') return ShieldCheck;
  if (category === 'hardware') return Cpu;
  return Layers;
}

/**
 * Grid card for a single tweak.
 *
 * Two click targets:
 *   1. The card body — opens TweakDetailModal with full description, risk
 *      explainer, warning, quick facts, reference link, and an inline
 *      Apply/Revert button.
 *   2. The Switch — toggles the tweak directly. The switch wrapper calls
 *      stopPropagation so it doesn't also open the modal.
 *
 * "Recommended" verdict is surfaced as a small star icon in the top-right
 * corner instead of a footer pill, so the footer row never overflows on
 * narrow viewports.
 */
export function TweakCard({ state, onToggle, disabled, disabledReason }: Props) {
  const [busy, setBusy] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const account = useAccount((s) => s.account);
  const openLoginModal = useAccount((s) => s.openModal);

  const checked = state.applied;
  const risk = RISK_META[state.risk];
  const requiresPremium = state.tier === 'premium';
  const userTier = account?.license.tier ?? 'free';
  const isLocked = requiresPremium && userTier !== 'premium';
  const Icon = pickIcon(state.id, state.category);
  const isRecommended = state.verdict === 'recommended' && !checked;

  const handleSwitch = async (next: boolean) => {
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

  // Stop the card click from firing when the user is interacting with the
  // switch, the lock CTA, or the premium tooltip's badge.
  const swallow = (e: MouseEvent) => e.stopPropagation();

  const openDetail = () => setDetailOpen(true);
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openDetail();
    }
  };

  return (
    <>
      <article
        role="button"
        tabIndex={0}
        onClick={openDetail}
        onKeyDown={onKey}
        className={cn(
          'vlm-soft-card group relative flex h-full cursor-pointer flex-col overflow-hidden p-4 transition-all duration-300',
          'hover:-translate-y-0.5 hover:border-[rgba(255, 255, 255, 0.35)] hover:shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255, 255, 255, 0.18)]',
          checked && 'border-[rgba(255, 255, 255, 0.4)] shadow-glow-mauve',
          disabled && 'opacity-60'
        )}
      >
        {/* Top hairline accent — only when applied or hovered */}
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-x-8 top-0 h-px transition-opacity duration-300',
            checked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          )}
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
          }}
        />

        {/* Recommended star — top-right corner, replaces the old "Önerilir" pill
            so the footer row keeps the switch in view on narrow viewports. */}
        {isRecommended && (
          <HintTip
            content={state.verdictReason ?? 'Vellum bu sistem için bunu öneriyor.'}
          >
            <span
              className="absolute right-3 top-3 z-[1] grid h-5 w-5 place-items-center rounded-full"
              style={{
                background:
                  'linear-gradient(135deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0.18))',
                border: '1px solid rgba(255, 255, 255, 0.4)'
              }}
              aria-label="Önerilir"
            >
              <Star
                className="h-2.5 w-2.5"
                style={{
                  color: 'var(--accent-soft)',
                  fill: 'var(--accent-soft)'
                }}
              />
            </span>
          </HintTip>
        )}

        {/* Header row: bare white-stroke icon + title (no container, no fill) */}
        <div className="flex items-start gap-3">
          <Icon
            className="h-4 w-4 shrink-0 mt-0.5 text-text-primary"
            strokeWidth={1.6}
          />
          <div className="min-w-0 flex-1">
            <div className={cn('flex items-center gap-1.5', isRecommended && 'pr-7')}>
              <h3 className="truncate font-display text-[14px] font-semibold leading-snug tracking-[-0.005em] text-text-primary">
                {state.name}
              </h3>
              {requiresPremium && (
                <span
                  onClick={swallow}
                  role="presentation"
                  className="contents"
                >
                  <HintTip
                    content={
                      isLocked
                        ? 'Premium gerektirir.'
                        : 'Premium özellik — hesabında aktif.'
                    }
                  >
                    <span
                      className={cn(
                        'inline-flex h-[16px] items-center gap-0.5 rounded px-1 font-mono text-[8.5px] font-bold uppercase tracking-[0.14em]',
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
                      <Sparkles className="h-2 w-2" />
                      Premium
                    </span>
                  </HintTip>
                </span>
              )}
            </div>
            <p className="mt-1 line-clamp-3 text-[12px] leading-[1.5] text-text-secondary">
              {state.description}
            </p>
          </div>
        </div>

        {/* Footer row — risk dot + warning chip + switch */}
        <div className="mt-auto flex items-center gap-2 pt-4">
          {/* Risk dot */}
          <span
            className="inline-flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-[0.16em]"
            style={{ color: risk.color }}
          >
            <span
              aria-hidden
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: risk.dot, boxShadow: `0 0 6px ${risk.dot}` }}
            />
            {risk.label}
          </span>

          {/* Warning chip — surfaced only when the tweak has hand-authored
              warning text. Without this guard we ended up rendering a
              redundant "Güvenli" chip right next to the "GÜVENLİ" risk
              pill on every safe tweak, which read as a duplicate. */}
          {state.warning && (
            <span onClick={swallow} role="presentation" className="contents">
              <HintTip content={state.warning}>
                <span
                  className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
                  style={{
                    color: 'var(--warning)',
                    borderColor: 'rgba(245,166,35,0.4)',
                    background: 'rgba(245,166,35,0.08)'
                  }}
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  Uyarı
                </span>
              </HintTip>
            </span>
          )}

          {/* Action — switch / lock */}
          <div
            className="ml-auto flex items-center gap-1"
            onClick={swallow}
            onKeyDown={(e) => e.stopPropagation()}
            role="presentation"
          >
            {disabled && disabledReason && (
              <HintTip content={disabledReason}>
                <span className="hidden truncate text-[10px] italic text-text-tertiary md:inline">
                  {disabledReason}
                </span>
              </HintTip>
            )}
            {isLocked && !disabled ? (
              <button
                type="button"
                onClick={() => void handleSwitch(true)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[rgba(255, 255, 255, 0.4)] bg-[rgba(255, 255, 255, 0.08)] px-2 font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#d4d4d4] hover:bg-[rgba(255, 255, 255, 0.16)]"
              >
                <Lock className="h-2.5 w-2.5" />
                Kilitli
              </button>
            ) : busy ? (
              <Loader2 className="h-4 w-4 animate-spin text-accent-soft" />
            ) : (
              <Switch
                checked={checked}
                onCheckedChange={handleSwitch}
                disabled={disabled || busy}
                aria-label={state.name}
              />
            )}
          </div>
        </div>
      </article>

      <TweakDetailModal
        state={state}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onToggle={onToggle}
        disabled={disabled}
        disabledReason={disabledReason}
      />
    </>
  );
}
