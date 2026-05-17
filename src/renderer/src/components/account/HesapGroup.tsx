import { useState, type ReactNode } from 'react';
import { Copy, Check, ExternalLink, LogOut, Loader2, Sparkles, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@renderer/components/ui/Button';
import { useAccount } from '@renderer/stores/account';

export function HesapGroup() {
  const account = useAccount((s) => s.account);
  const hydrated = useAccount((s) => s.hydrated);
  const openModal = useAccount((s) => s.openModal);

  const startLogin = async () => {
    openModal();
    try {
      await window.api.account.startLogin();
    } catch (err) {
      toast.error(`Giriş başlatılamadı: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <Group title="Hesap">
      {!hydrated && <SkeletonRow />}
      {hydrated && !account && (
        <SignedOutRow onLogin={startLogin} />
      )}
      {hydrated && account && (
        <SignedInBlock account={account} />
      )}
    </Group>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-3 px-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">
        {title}
      </h2>
      <div
        className="overflow-hidden rounded-2xl border border-border-subtle [&>*+*]:border-t [&>*+*]:border-border-subtle"
        style={{
          background:
            'linear-gradient(180deg, rgba(26, 26, 26, 0.5) 0%, rgba(16, 16, 16, 1) 100%)'
        }}
      >
        {children}
      </div>
    </section>
  );
}

function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 px-5 py-4">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-text-tertiary" />
      <span className="text-[12px] text-text-tertiary">Hesap durumu kontrol ediliyor…</span>
    </div>
  );
}

function SignedOutRow({ onLogin }: { onLogin: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5">
      <div className="flex items-start gap-3">
        <div
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border-subtle"
          style={{ background: 'rgba(255, 255, 255, 0.1)' }}
        >
          <UserPlus className="h-4 w-4 text-accent-soft" />
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-text-primary">
            Hesabınla bağlan
          </div>
          <div className="mt-0.5 text-[12px] text-text-secondary">
            Profilini, lisansını ve cihazlarını senkronize et. Premium tweak&apos;ler giriş gerektirir.
          </div>
        </div>
      </div>
      <Button variant="primary" size="md" onClick={onLogin}>
        <ExternalLink className="h-3.5 w-3.5" />
        Site üzerinden giriş yap
      </Button>
    </div>
  );
}

function SignedInBlock({ account }: { account: NonNullable<ReturnType<typeof useAccount.getState>['account']> }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const initials = (() => {
    const src = (account.user.name?.trim() || account.user.email).split(/\s+/);
    return src.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
  })();

  const onCopy = () => {
    void navigator.clipboard.writeText(account.license.key).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const logout = async () => {
    setBusy(true);
    try {
      await window.api.account.logout();
      toast.success('Çıkış yapıldı');
    } finally {
      setBusy(false);
    }
  };

  const tier = account.license.tier;
  const tierLabel = tier === 'premium' ? 'Premium' : 'Free';

  return (
    <>
      <div className="flex items-center gap-4 px-5 py-5">
        {account.user.image ? (
          <img
            src={account.user.image}
            alt={account.user.name ?? account.user.email}
            className="h-12 w-12 rounded-full object-cover"
            style={{ border: '1px solid rgba(255, 255, 255, 0.4)' }}
          />
        ) : (
          <div
            className="grid h-12 w-12 place-items-center rounded-full font-display text-[14px] font-semibold tabular-nums"
            style={{
              background: 'linear-gradient(135deg, #ffffff, #d4d4d4)',
              color: '#0a0a0a',
              boxShadow:
                '0 4px 14px -6px rgba(255,255,255,0.4), inset 0 0 0 1px rgba(255,255,255,0.6)'
            }}
          >
            {initials}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="truncate text-[14px] font-semibold text-text-primary">
              {account.user.name ?? 'Hesap'}
            </div>
            <span
              className="inline-flex h-5 items-center rounded px-1.5 text-[10.5px] font-semibold uppercase tracking-wide"
              style={{
                background:
                  tier === 'premium'
                    ? 'linear-gradient(135deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0.18))'
                    : 'var(--bg-elevated)',
                color: tier === 'premium' ? 'var(--accent-soft)' : 'var(--text-tertiary)',
                border:
                  tier === 'premium'
                    ? '1px solid rgba(255, 255, 255, 0.4)'
                    : '1px solid var(--border-default)'
              }}
            >
              {tier === 'premium' && <Sparkles className="mr-1 h-2.5 w-2.5" />}
              {tierLabel}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[12px] text-text-secondary">
            {account.user.email}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div className="min-w-0">
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-text-tertiary">
            Lisans anahtarı
          </div>
          <code className="mt-1 block truncate font-mono text-[12.5px] tracking-[0.06em] text-text-primary">
            {account.license.key}
          </code>
        </div>
        <Button variant="secondary" size="sm" onClick={onCopy}>
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-success" />
              Kopyalandı
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Kopyala
            </>
          )}
        </Button>
      </div>

      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div>
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-text-tertiary">
            Cihazlar
          </div>
          <div className="mt-1 text-[13px] text-text-primary">
            <span className="font-semibold">{account.license.machinesUsed}</span>
            <span className="mx-1 text-text-tertiary">/</span>
            {account.license.machinesAllowed} aktif
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => window.open('https://vellumtweaks.com/dashboard/devices', '_blank')}
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Site&apos;de yönet
        </Button>
      </div>

      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <div>
          <div className="text-[14px] font-medium text-text-primary">Çıkış yap</div>
          <div className="mt-0.5 text-[12px] text-text-secondary">
            Bu cihazda oturumu sonlandırır. Lisans aktivasyonu silinmez — site &gt; Cihazlar üzerinden kaldır.
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={logout} disabled={busy}>
          <LogOut className="h-3.5 w-3.5" />
          Çıkış
        </Button>
      </div>
    </>
  );
}
