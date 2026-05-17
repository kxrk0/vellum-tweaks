import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronUp,
  Sparkles,
  Settings as SettingsIcon,
  LogOut,
  ExternalLink,
  KeyRound
} from 'lucide-react';
import { toast } from 'sonner';
import { useAccount } from '@renderer/stores/account';
import { cn } from '@renderer/lib/cn';

function initials(name: string | null | undefined, email: string): string {
  const src = (name && name.trim()) || email;
  return (
    src
      .split(/[\s.@]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

/**
 * Persistent Vellum identity at the bottom of the sidebar — avatar + name +
 * tier rosette + chevron. Click opens an upward-opening menu so the popover
 * never collides with content above it.
 *
 * Reads from the account store, which AccountListener keeps in sync. If the
 * user is somehow not signed in (auth gate should prevent this), we still
 * render a quiet "Giriş yap" pill rather than blanking out.
 */
export function SidebarAccountChip() {
  const account = useAccount((s) => s.account);
  const openModal = useAccount((s) => s.openModal);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!ref.current) return;
      if (!ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const logout = async () => {
    setOpen(false);
    try {
      await window.api.account.logout();
      toast.success('Çıkış yapıldı');
    } catch (e) {
      toast.error(`Çıkış başarısız: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const startLogin = () => {
    openModal();
    void window.api.account.startLogin();
  };

  if (!account) {
    return (
      <button
        type="button"
        onClick={startLogin}
        className="vlm-nav-item flex h-11 w-full items-center gap-3 rounded-xl border border-border-subtle px-3 text-[13px] font-medium text-text-secondary hover:text-text-primary"
        style={{
          background:
            'linear-gradient(135deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.06))'
        }}
      >
        <KeyRound className="h-4 w-4 text-accent-soft" />
        <span className="truncate">Hesabınla bağlan</span>
      </button>
    );
  }

  const tier = account.license.tier;
  const tierLabel = tier === 'premium' ? 'PREMIUM' : 'FREE';
  const displayName = account.user.name?.trim() || account.user.email.split('@')[0]!;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="vlm-bevel group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors duration-200"
        style={{
          borderColor: 'var(--border-subtle)',
          background:
            'linear-gradient(180deg, rgba(31, 31, 31, 0.78) 0%, rgba(20, 20, 20, 0.85) 100%)'
        }}
        aria-expanded={open}
        aria-label="Hesap menüsü"
      >
        {/* Avatar */}
        <div className="relative h-9 w-9 shrink-0">
          {account.user.image ? (
            <img
              src={account.user.image}
              alt={displayName}
              className="h-9 w-9 rounded-lg object-cover"
              style={{
                border: '1px solid rgba(255, 255, 255, 0.4)',
                boxShadow: '0 0 0 1px rgba(0,0,0,0.4)'
              }}
            />
          ) : (
            <div
              className="grid h-9 w-9 place-items-center rounded-lg font-display text-[12px] font-semibold tabular-nums"
              style={{
                background: 'linear-gradient(135deg, #ffffff, #d4d4d4)',
                color: '#0a0a0a',
                boxShadow:
                  '0 4px 12px -6px rgba(255,255,255,0.4), inset 0 0 0 1px rgba(255,255,255,0.6), 0 0 0 1px rgba(0,0,0,0.4)'
              }}
            >
              {initials(account.user.name, account.user.email)}
            </div>
          )}
        </div>

        {/* Identity */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-semibold text-text-primary">
              {displayName}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span
              className="inline-flex h-[15px] items-center rounded-[4px] px-1 font-mono text-[8.5px] font-bold tracking-[0.14em]"
              style={
                tier === 'premium'
                  ? {
                      background:
                        'linear-gradient(135deg, rgba(255, 255, 255, 0.28), rgba(255, 255, 255, 0.22))',
                      border: '1px solid rgba(255, 255, 255, 0.4)',
                      color: 'var(--gold-soft)'
                    }
                  : {
                      background: 'rgba(255, 255, 255, 0.08)',
                      border: '1px solid var(--border-default)',
                      color: 'var(--text-tertiary)'
                    }
              }
            >
              {tier === 'premium' && <Sparkles className="mr-0.5 h-2 w-2" />}
              {tierLabel}
            </span>
            <span className="truncate text-[10.5px] text-text-tertiary">
              {account.license.machinesUsed}/{account.license.machinesAllowed} cihaz
            </span>
          </div>
        </div>

        <ChevronUp
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-text-tertiary transition-transform duration-200',
            open ? 'rotate-0' : 'rotate-180'
          )}
        />
      </button>

      {/* Dropdown — opens upward */}
      <div
        className={cn(
          'absolute bottom-[calc(100%+8px)] left-0 right-0 origin-bottom',
          'transition-[opacity,transform] duration-200 ease-out',
          open
            ? 'pointer-events-auto translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-1 opacity-0'
        )}
      >
        <div
          className="aurora-glass overflow-hidden rounded-xl"
          style={{
            background:
              'linear-gradient(180deg, rgba(31, 31, 31, 0.96) 0%, rgba(20, 20, 20, 0.96) 100%)',
            boxShadow:
              '0 24px 60px -20px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.04)'
          }}
        >
          {/* Hairline */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-8 top-0 h-px"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.45), rgba(255, 255, 255, 0.45), transparent)'
            }}
          />
          <div className="border-b border-border-subtle px-3.5 py-3">
            <div className="truncate text-[12px] font-semibold text-text-primary">
              {displayName}
            </div>
            <div className="truncate text-[10.5px] text-text-tertiary">
              {account.user.email}
            </div>
          </div>

          <div className="flex flex-col p-1.5">
            <MenuItem
              icon={<SettingsIcon className="h-3.5 w-3.5" />}
              label="Hesap & Ayarlar"
              onClick={() => {
                setOpen(false);
                navigate('/settings');
              }}
            />
            <MenuItem
              icon={<ExternalLink className="h-3.5 w-3.5" />}
              label="Site dashboard'u"
              onClick={() => {
                setOpen(false);
                window.open(
                  'https://vellumtweaks.com/dashboard',
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            />
            <div className="my-1 h-px bg-border-subtle" />
            <MenuItem
              icon={<LogOut className="h-3.5 w-3.5" />}
              label="Çıkış yap"
              danger
              onClick={logout}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors',
        danger
          ? 'text-text-secondary hover:bg-[rgba(201,87,87,0.12)] hover:text-danger'
          : 'text-text-secondary hover:bg-white/5 hover:text-text-primary'
      )}
    >
      {icon}
      {label}
    </button>
  );
}
