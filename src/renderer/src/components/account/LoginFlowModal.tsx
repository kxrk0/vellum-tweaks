import {
  Loader2,
  ExternalLink,
  Check,
  AlertTriangle,
  Sparkles,
  ShieldCheck,
  ShieldAlert
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from '@renderer/components/ui/Dialog';
import { Button } from '@renderer/components/ui/Button';
import { useAccount } from '@renderer/stores/account';

export function LoginFlowModal() {
  const modalOpen = useAccount((s) => s.modalOpen);
  const phase = useAccount((s) => s.loginPhase);
  const manualCode = useAccount((s) => s.manualCode);
  const errorMessage = useAccount((s) => s.errorMessage);
  const arrivedVia = useAccount((s) => s.arrivedVia);
  const closeModal = useAccount((s) => s.closeModal);
  const resetLogin = useAccount((s) => s.resetLogin);

  const onOpenChange = (open: boolean) => {
    if (!open) {
      // Don't allow closing during the brief verifying/success windows.
      if (phase === 'verifying' || phase === 'success') return;
      // 'confirming' is closable: counts as a decline.
      if (phase === 'confirming') {
        void window.api.account.declineLogin();
        closeModal();
        return;
      }
      void window.api.account.cancelLogin();
      closeModal();
    }
  };

  const retry = () => {
    resetLogin();
    void window.api.account.startLogin();
  };

  const confirm = () => {
    void window.api.account.confirmLogin();
  };

  const decline = () => {
    void window.api.account.declineLogin();
    closeModal();
  };

  return (
    <Dialog open={modalOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[460px] p-0 overflow-hidden">
        <div
          className="pointer-events-none absolute inset-x-12 top-0 h-px"
          style={{
            background:
              phase === 'success'
                ? 'linear-gradient(90deg, transparent, rgba(110,166,113,0.65), transparent)'
                : phase === 'error'
                  ? 'linear-gradient(90deg, transparent, rgba(201,87,87,0.55), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
          }}
        />

        <div className="px-6 pt-6 pb-3">
          <div className="flex items-center gap-3">
            <PhaseGlyph phase={phase} />
            <div className="min-w-0 flex-1">
              <DialogTitle className="font-display text-[18px]">
                {phaseTitle(phase)}
              </DialogTitle>
              <DialogDescription className="mt-0.5">
                {phaseSubtitle(phase, errorMessage)}
              </DialogDescription>
            </div>
          </div>
        </div>

        <div className="px-6 pb-6">
          {(phase === 'opening' || phase === 'waiting') && (
            <WaitingPanel manualCode={manualCode} onCancel={() => onOpenChange(false)} />
          )}

          {phase === 'confirming' && (
            <ConfirmPanel
              arrivedVia={arrivedVia}
              onConfirm={confirm}
              onDecline={decline}
            />
          )}

          {phase === 'verifying' && <VerifyingPanel />}

          {phase === 'success' && <SuccessPanel />}

          {phase === 'error' && (
            <ErrorPanel
              message={errorMessage}
              onClose={() => onOpenChange(false)}
              onRetry={retry}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Phase metadata ─────────────────────────────────────────────────────── */

function phaseTitle(phase: ReturnType<typeof useAccount.getState>['loginPhase']): string {
  switch (phase) {
    case 'opening':
    case 'waiting':
      return 'Tarayıcıda devam et';
    case 'confirming':
      return 'Onayını bekliyorum';
    case 'verifying':
      return 'Lisans doğrulanıyor';
    case 'success':
      return 'Hoş geldin';
    case 'error':
      return 'Bir şeyler ters gitti';
    default:
      return 'Hesabınla bağlan';
  }
}

function phaseSubtitle(
  phase: ReturnType<typeof useAccount.getState>['loginPhase'],
  errorMessage: string | null
): string {
  switch (phase) {
    case 'opening':
    case 'waiting':
      return 'Tarayıcı açıldı. Site üzerinden giriş yap, gerisini biz hallederiz.';
    case 'confirming':
      return 'Tarayıcıdan bir oturum bilgisi geldi. Bu cihazı senin lisansına bağlamadan önce onayını istiyorum.';
    case 'verifying':
      return 'Site ile el sıkışıyoruz, lisansını bu cihaza bağlıyoruz.';
    case 'success':
      return 'Hesabın bu cihaza bağlandı. Birkaç saniye içinde panele alacağım.';
    case 'error':
      return errorMessage ?? 'Tekrar dene.';
    default:
      return '';
  }
}

function PhaseGlyph({
  phase
}: {
  phase: ReturnType<typeof useAccount.getState>['loginPhase'];
}) {
  const isSuccess = phase === 'success';
  const isError = phase === 'error';
  const isVerifying = phase === 'verifying';
  const isConfirming = phase === 'confirming';

  return (
    <div className="relative">
      <div
        className="grid h-11 w-11 place-items-center rounded-xl"
        style={{
          background: isSuccess
            ? 'linear-gradient(135deg, #6ea671, #d4d4d4)'
            : isError
              ? 'linear-gradient(135deg, #c95757, #a04444)'
              : isConfirming
                ? 'linear-gradient(135deg, #d4d4d4, #ffffff)'
                : 'linear-gradient(135deg, #ffffff, #d4d4d4)',
          boxShadow:
            isSuccess
              ? '0 8px 24px -8px rgba(110,166,113,0.5), inset 0 0 0 1px rgba(255,255,255,0.12)'
              : isError
                ? '0 8px 24px -8px rgba(201,87,87,0.45), inset 0 0 0 1px rgba(255,255,255,0.08)'
                : isConfirming
                  ? '0 8px 24px -8px rgba(255, 255, 255, 0.5), inset 0 0 0 1px rgba(255,255,255,0.12)'
                  : '0 8px 24px -8px rgba(255, 255, 255, 0.4), inset 0 0 0 1px rgba(255,255,255,0.1)'
        }}
      >
        {isSuccess ? (
          // Dark green bg → white icon reads correctly.
          <Check className="h-5 w-5 text-white" strokeWidth={3} />
        ) : isError ? (
          // Deep red bg → white icon reads correctly.
          <AlertTriangle className="h-5 w-5 text-white" />
        ) : isConfirming ? (
          // White-gradient bg — icon must be dark to be visible.
          <ShieldAlert className="h-5 w-5" style={{ color: '#0a0a0a' }} />
        ) : isVerifying ? (
          <ShieldCheck className="h-5 w-5" style={{ color: '#0a0a0a' }} />
        ) : (
          <Sparkles className="h-5 w-5" style={{ color: '#0a0a0a' }} />
        )}
      </div>
      {(isVerifying || isConfirming) && (
        <div
          aria-hidden
          className="vlm-pulse absolute -inset-1 -z-10 rounded-2xl blur-md"
          style={{
            background:
              'radial-gradient(closest-side, rgba(255, 255, 255, 0.5), transparent)'
          }}
        />
      )}
    </div>
  );
}

/* ─── Phase panels ───────────────────────────────────────────────────────── */

function WaitingPanel({
  manualCode,
  onCancel
}: {
  manualCode: string | null;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex items-center gap-3 rounded-xl border border-border-subtle p-4"
        style={{
          background:
            'linear-gradient(180deg, rgba(26, 26, 26, 0.5) 0%, rgba(16, 16, 16, 1) 100%)'
        }}
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent-soft" />
        <div className="flex-1 text-[13px] text-text-secondary">
          Tarayıcıdaki onayını bekliyorum… Bu pencereyi kapatma.
        </div>
      </div>

      {manualCode && (
        <div
          className="rounded-xl border border-border-subtle p-4"
          style={{
            background:
              'linear-gradient(180deg, rgba(26, 26, 26, 0.4) 0%, rgba(16, 16, 16, 1) 100%)'
          }}
        >
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">
            Manuel doğrulama kodu
          </div>
          <div className="mt-2 font-mono text-[20px] font-semibold tracking-[0.18em] text-text-primary">
            {manualCode}
          </div>
          <div className="mt-2 text-[11.5px] leading-relaxed text-text-tertiary">
            Tarayıcıda &quot;Vellum Tweaks&apos;i aç&quot; istemi çıkmazsa, sayfadaki kodu yukarıdakiyle eşleştir.
          </div>
        </div>
      )}

      <Button variant="ghost" size="sm" onClick={onCancel} className="self-end">
        Vazgeç
      </Button>
    </div>
  );
}

function ConfirmPanel({
  arrivedVia,
  onConfirm,
  onDecline
}: {
  arrivedVia: 'protocol' | 'polling' | null;
  onConfirm: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div
        className="rounded-xl border p-4"
        style={{
          borderColor: 'rgba(255, 255, 255, 0.32)',
          background:
            'linear-gradient(180deg, rgba(80,55,18,0.16) 0%, rgba(16, 16, 16, 1) 100%)'
        }}
      >
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--gold-soft)]">
          {arrivedVia === 'protocol' ? 'Tarayıcıdan geldi' : 'Manuel kod ile geldi'}
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-text-secondary">
          Bir oturum bilgisi (deviceToken) bu cihazına ulaştı. Bunu lisansına bağlamak için <span className="text-text-primary font-semibold">açık iznin</span> gerekiyor — bu yüzden henüz bir şey yapmadım.
        </p>
        <ul className="mt-3 space-y-1.5 text-[12px] leading-relaxed text-text-tertiary">
          <li className="flex items-start gap-2">
            <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-soft)]" />
            Cihazına bir lisans aktivasyon kaydı oluşturulacak.
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-soft)]" />
            Premium tweak&apos;ler hesabının tier&apos;ına göre açılacak.
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent-soft)]" />
            Bu cihazı dilediğin zaman site &gt; Cihazlar üzerinden kaldırabilirsin.
          </li>
        </ul>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button variant="ghost" size="md" onClick={onDecline}>
          Reddet
        </Button>
        <Button variant="primary" size="md" onClick={onConfirm}>
          <Check className="h-3.5 w-3.5" />
          Bu cihazı bağla
        </Button>
      </div>
    </div>
  );
}

function VerifyingPanel() {
  return (
    <div className="flex flex-col gap-3">
      <div className="vlm-stagger flex flex-col gap-2">
        <Step label="Lisans aranıyor" status="done" />
        <Step label="Cihaz lisansa bağlanıyor" status="active" />
        <Step label="Profil senkronize ediliyor" status="pending" />
      </div>
      <div
        className="mt-1 h-1 overflow-hidden rounded-full bg-bg-elevated"
      >
        <div
          className="h-full rounded-full"
          style={{
            width: '66%',
            background: 'linear-gradient(90deg, #ffffff, #d4d4d4)',
            boxShadow: '0 0 12px rgba(255, 255, 255, 0.45)',
            animation: 'vlm-shimmer 1.6s linear infinite',
            backgroundSize: '200% 100%'
          }}
        />
      </div>
    </div>
  );
}

function Step({
  label,
  status
}: {
  label: string;
  status: 'pending' | 'active' | 'done';
}) {
  return (
    <div className="flex items-center gap-3">
      <span
        className="grid h-5 w-5 place-items-center rounded-full"
        style={{
          background:
            status === 'done'
              ? 'linear-gradient(135deg, #6ea671, #d4d4d4)'
              : status === 'active'
                ? 'linear-gradient(135deg, #ffffff, #d4d4d4)'
                : 'var(--bg-elevated)',
          border:
            status === 'pending' ? '1px solid var(--border-default)' : 'none'
        }}
      >
        {status === 'done' && (
          // Dark green bg → white check.
          <Check className="h-3 w-3 text-white" strokeWidth={3} />
        )}
        {status === 'active' && (
          // White-gradient bg → dark spinner.
          <Loader2 className="h-3 w-3 animate-spin" style={{ color: '#0a0a0a' }} />
        )}
      </span>
      <span
        className="text-[13px]"
        style={{
          color:
            status === 'pending' ? 'var(--text-tertiary)' : 'var(--text-primary)'
        }}
      >
        {label}
      </span>
    </div>
  );
}

function SuccessPanel() {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-xl border p-5 text-center"
      style={{
        borderColor: 'rgba(110,166,113,0.35)',
        background:
          'linear-gradient(180deg, rgba(60,120,80,0.14) 0%, rgba(16, 16, 16, 1) 100%)'
      }}
    >
      <span className="text-[12px] font-medium uppercase tracking-[0.18em] text-success">
        ✓ Bağlandı
      </span>
      <p className="text-[13px] leading-relaxed text-text-secondary">
        Lisans bilgilerin Ayarlar &rsaquo; Hesap altında. Şimdi panele alıyorum.
      </p>
    </div>
  );
}

function ErrorPanel({
  message,
  onClose,
  onRetry
}: {
  message: string | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div
        className="rounded-xl border p-4 text-[13px] text-text-secondary"
        style={{
          borderColor: 'rgba(201,87,87,0.4)',
          background:
            'linear-gradient(180deg, rgba(80,30,30,0.18) 0%, rgba(16, 16, 16, 1) 100%)'
        }}
      >
        {message ?? 'Beklenmeyen bir şey oldu.'}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Kapat
        </Button>
        <Button variant="primary" size="sm" onClick={onRetry}>
          <ExternalLink className="h-3.5 w-3.5" />
          Tekrar dene
        </Button>
      </div>
    </div>
  );
}
