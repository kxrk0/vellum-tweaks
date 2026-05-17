import { useEffect, useState, type ReactNode } from 'react';
import {
  FolderOpen,
  RefreshCw,
  Trash2,
  Sparkles,
  Download,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  Gamepad2
} from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Switch } from '@renderer/components/ui/Switch';
import { Button } from '@renderer/components/ui/Button';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { useSettings } from '@renderer/stores/settings';
import { useUpdate } from '@renderer/stores/update';
import { useTweaks } from '@renderer/stores/tweaks';
import { HesapGroup } from '@renderer/components/account/HesapGroup';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import type { SystemInfo } from '@shared/types';

export function SettingsPage() {
  const settings = useSettings();
  const update = useUpdate();
  const appliedCount = useTweaks(
    (s) => Object.values(s.byId).filter((t) => t.applied).length
  );
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [openNuke, setOpenNuke] = useState(false);
  const [creatingRestore, setCreatingRestore] = useState(false);

  useEffect(() => {
    window.api.system.getInfo().then(setInfo).catch(() => undefined);
  }, []);

  // Sync the Discord pref to main on every change. The main process owns
  // the actual RPC connection; the renderer just stores the user's
  // preference and tells main when it flips.
  useEffect(() => {
    void window.api.discord
      .setEnabled(settings.discordRichPresence)
      .catch(() => undefined);
  }, [settings.discordRichPresence]);

  const checkNow = async () => {
    try {
      await window.api.updates.checkNow();
      toast.success('Güncelleme kontrolü başlatıldı');
    } catch (e) {
      toast.error(`Kontrol başarısız: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const createManualRestorePoint = async () => {
    setCreatingRestore(true);
    try {
      // Show progress immediately — Checkpoint-Computer typically takes 5-15s.
      const id = toast.loading('Sistem geri yükleme noktası oluşturuluyor…');
      const r = await window.api.system.createRestorePoint(
        `Vellum: manuel anlık görüntü ${new Date().toLocaleString('tr-TR')}`
      );
      toast.dismiss(id);
      if (r.ok) {
        toast.success('Geri yükleme noktası oluşturuldu', {
          description:
            'Windows → Sistem Koruması → Geri Yükle bölümünden bu noktaya dönebilirsin.'
        });
      } else {
        toast.error('Geri yükleme noktası oluşturulamadı', {
          description:
            r.message ??
            'Sistem Koruması kapalı olabilir. Windows → Sistem Koruması üzerinden açılabilir.'
        });
      }
    } finally {
      setCreatingRestore(false);
    }
  };

  const revertAll = async () => {
    try {
      const r = await window.api.tweaks.revertAll();
      if (r.ok) toast.success('Tüm değişiklikler geri alındı');
      else toast.error(r.message ?? 'Geri alma başarısız');
    } catch (e) {
      toast.error(`Hata: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={9}
          label="Ayarlar"
          notes={[
            info?.appVersion ? `V${info.appVersion}` : 'BOOT',
            info?.isAdministrator ? 'ADMIN' : 'USER',
            'WORKBENCH'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Ayarlar"
        title="atölyesi."
        titleAccent="Vellum'un"
        subtitle="Tercihler, bakım, hesap, sürüm — bu uygulamaya dair her şey tek bir yerde."
      />

      {/* Pending update card — surfaces an active update when the modal is dismissed. */}
      {update.phase !== 'idle' && (
        <PendingUpdateCard
          phase={update.phase}
          newVersion={update.newVersion}
          currentVersion={info?.appVersion ?? null}
          percent={update.percent}
          errorMessage={update.errorMessage}
          onShowDetails={update.openModal}
          onDownload={() => {
            update.setDownloading(0);
            void window.api.updates.downloadNow();
          }}
          onInstall={() => void window.api.updates.installNow()}
          onRetry={() => {
            update.setDownloading(0);
            void window.api.updates.downloadNow();
          }}
        />
      )}

      <HesapGroup />

      <SettingsGroup title="Güncelleme">
        <Row
          title="Otomatik güncelleme"
          description="Açılışta sessiz kontrol, yeni sürüm bulunduğunda bildirim."
        >
          <Switch
            checked={settings.autoUpdate}
            onCheckedChange={(v) => settings.setAutoUpdate(v)}
          />
        </Row>
        <Row
          title="Manuel kontrol"
          description="Sunucuya hemen sor, yeni sürüm varsa modal aç."
        >
          <Button variant="secondary" size="sm" onClick={checkNow}>
            <RefreshCw className="h-3.5 w-3.5" />
            Kontrol et
          </Button>
        </Row>
      </SettingsGroup>

      <SettingsGroup title="Entegrasyonlar">
        <Row
          title="Discord Rich Presence"
          description="Boost & Play sırasında Discord'da 'Oynuyor: Vellum Tweaks · Boosting <oyun>' gözükür. Discord açık değilse no-op."
        >
          <div className="flex items-center gap-2">
            <Gamepad2 className="h-3.5 w-3.5 text-text-tertiary" />
            <Switch
              checked={settings.discordRichPresence}
              onCheckedChange={(v) => settings.setDiscordRichPresence(v)}
            />
          </div>
        </Row>
      </SettingsGroup>

      <SettingsGroup title="Bakım ve dosyalar">
        <Row title="Log klasörü" description="%APPDATA%\\vellum-tweaks\\logs">
          <Button variant="secondary" size="sm" onClick={() => window.api.system.openLogFolder()}>
            <FolderOpen className="h-3.5 w-3.5" /> Aç
          </Button>
        </Row>
        <Row
          title="Yedek klasörü"
          description="Tweak öncesi alınan .reg ve JSON yedekleri."
        >
          <Button variant="secondary" size="sm" onClick={() => window.api.tweaks.openBackupFolder()}>
            <FolderOpen className="h-3.5 w-3.5" /> Aç
          </Button>
        </Row>
        <Row
          title="Sistem geri yükleme noktası"
          description="Windows snapshot'ı. İleri risk tweak'lerden önce zaten otomatik oluşturulur — bunu manuel kontrol için kullan."
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={creatingRestore}
            onClick={createManualRestorePoint}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {creatingRestore ? 'Oluşturuluyor…' : 'Snapshot al'}
          </Button>
        </Row>
      </SettingsGroup>

      <SettingsGroup title="Tehlikeli bölge" tone="danger">
        <Row
          title="Tüm değişiklikleri geri al"
          description={
            appliedCount > 0
              ? `${appliedCount} aktif tweak var. Hepsi yedeklerden geri yüklenir.`
              : 'Şu an Vellum tarafından uygulanmış tweak yok.'
          }
        >
          <Button
            variant="danger"
            size="sm"
            disabled={appliedCount === 0}
            onClick={() => setOpenNuke(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Hepsini geri al
          </Button>
        </Row>
      </SettingsGroup>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-text-tertiary">
        <span>
          Vellum Tweaks · v{info?.appVersion ?? '—'} · {info?.windowsVersion ?? '—'}
        </span>
        <span className="font-mono">
          {info?.isAdministrator ? 'Yönetici' : 'Standart kullanıcı'}
        </span>
      </div>

      <ConfirmDialog
        open={openNuke}
        onOpenChange={setOpenNuke}
        title={`${appliedCount} tweak'i geri al?`}
        description="Vellum'un uyguladığı her tweak yedeklerden geri yüklenir. İşlem birkaç saniye sürebilir, etkilerin tamamı için sistem yeniden başlatılmalı."
        confirmLabel="Hepsini geri al"
        destructive
        onConfirm={revertAll}
      />
    </PageContainer>
  );
}

/* ─── Pending update card ────────────────────────────────────────────────── */

interface PendingProps {
  phase: 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  newVersion: string | null;
  currentVersion: string | null;
  percent: number;
  errorMessage: string | null;
  onShowDetails: () => void;
  onDownload: () => void;
  onInstall: () => void;
  onRetry: () => void;
}

function PendingUpdateCard(props: PendingProps) {
  const {
    phase,
    newVersion,
    currentVersion,
    percent,
    errorMessage,
    onShowDetails,
    onDownload,
    onInstall,
    onRetry
  } = props;
  const pct = Math.round(percent);

  const headline =
    phase === 'available'
      ? 'Yeni sürüm hazır'
      : phase === 'downloading'
      ? 'Güncelleme indiriliyor'
      : phase === 'downloaded'
      ? 'Güncelleme yüklemeye hazır'
      : phase === 'installing'
      ? 'Yeniden başlatılıyor'
      : 'Güncelleme hatası';

  const description =
    phase === 'available'
      ? 'Şimdi indirip yeniden başlatabilirsin, ya da sonra dönebilirsin.'
      : phase === 'downloading'
      ? 'Arka planda iniyor. Uygulamayı kullanmaya devam edebilirsin.'
      : phase === 'downloaded'
      ? 'Yeni sürümü yüklemek için yeniden başlat.'
      : phase === 'installing'
      ? 'Vellum kapanıp installer başlatılıyor. Birkaç saniye sürebilir.'
      : (errorMessage ?? 'İndirme tamamlanamadı.');

  const Icon = phase === 'error' ? AlertTriangle : phase === 'downloaded' ? RefreshCw : Sparkles;

  return (
    <section className="vlm-rise vlm-rise-1 mb-6">
      <div
        className="aurora-card-interactive relative overflow-hidden rounded-2xl border p-5"
        style={{
          borderColor:
            phase === 'error'
              ? 'rgba(201,87,87,0.4)'
              : 'rgba(255, 255, 255, 0.4)',
          background:
            phase === 'error'
              ? 'linear-gradient(135deg, rgba(201,87,87,0.08), rgba(201,87,87,0.02))'
              : 'linear-gradient(135deg, rgba(255, 255, 255, 0.1), rgba(255, 255, 255, 0.06))'
        }}
      >
        {/* Top hairline */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{
            background:
              phase === 'error'
                ? 'linear-gradient(90deg, transparent, rgba(201,87,87,0.55), transparent)'
                : 'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
          }}
        />

        <div className="flex items-start gap-4">
          <div
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl"
            style={{
              background:
                phase === 'error'
                  ? 'linear-gradient(135deg, #c95757, #a04444)'
                  : 'linear-gradient(135deg, #ffffff, #d4d4d4)',
              boxShadow:
                phase === 'error'
                  ? '0 6px 24px -8px rgba(201,87,87,0.4), inset 0 0 0 1px rgba(255,255,255,0.08)'
                  : '0 6px 24px -8px rgba(255, 255, 255, 0.4), inset 0 0 0 1px rgba(255,255,255,0.6)'
            }}
          >
            {/* Error tile uses red bg → white icon. Every other phase has
                a white tile → icon must go dark to remain visible. */}
            <Icon
              className="h-5 w-5"
              style={{ color: phase === 'error' ? '#ffffff' : '#0a0a0a' }}
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <h3 className="font-display text-[16px] font-semibold tracking-tight text-text-primary">
                {headline}
              </h3>
              {newVersion && phase !== 'error' && (
                <span className="font-mono text-[12px] text-text-secondary">
                  v{currentVersion ?? '—'}
                </span>
              )}
              {newVersion && phase !== 'error' && (
                <ArrowRight className="h-3 w-3 text-text-tertiary" />
              )}
              {newVersion && phase !== 'error' && (
                <span
                  className="rounded-md px-1.5 py-0.5 font-mono text-[12px] font-semibold tabular-nums"
                  style={{
                    background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                    color: '#0a0a0a',
                    boxShadow:
                      '0 4px 14px -6px rgba(255,255,255,0.5), inset 0 0 0 1px rgba(255,255,255,0.6)'
                  }}
                >
                  v{newVersion}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              {description}
            </p>

            {phase === 'downloading' && (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-text-tertiary">
                  <span>İlerleme</span>
                  <span className="font-mono text-text-primary">%{pct}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-bg-elevated">
                  <div
                    className="h-full rounded-full transition-[width] duration-300 ease-out"
                    style={{
                      width: `${Math.max(2, pct)}%`,
                      background: 'linear-gradient(90deg, #ffffff, #d4d4d4)',
                      boxShadow: '0 0 12px rgba(255, 255, 255, 0.45)'
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-col items-end gap-2">
            {phase === 'available' && (
              <>
                <Button variant="primary" size="md" onClick={onDownload}>
                  <Download className="h-3.5 w-3.5" />
                  Şimdi indir
                </Button>
                <Button variant="ghost" size="sm" onClick={onShowDetails}>
                  Detayları gör
                </Button>
              </>
            )}
            {phase === 'downloaded' && (
              <Button variant="primary" size="md" onClick={onInstall}>
                <RefreshCw className="h-3.5 w-3.5" />
                Yeniden başlat
              </Button>
            )}
            {phase === 'installing' && (
              <Button variant="primary" size="md" disabled>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Yeniden başlatılıyor…
              </Button>
            )}
            {phase === 'error' && (
              <Button variant="primary" size="md" onClick={onRetry}>
                <RefreshCw className="h-3.5 w-3.5" />
                Tekrar dene
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Group + Row ─────────────────────────────────────────────────────────── */

function SettingsGroup({
  title,
  tone,
  children
}: {
  title: string;
  tone?: 'danger';
  children: ReactNode;
}) {
  return (
    <section className="mb-6">
      <h2
        className={`mb-3 px-1 text-[11px] font-semibold uppercase tracking-[0.16em] ${
          tone === 'danger' ? 'text-danger' : 'text-text-tertiary'
        }`}
      >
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

function Row({
  title,
  description,
  children
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-text-primary">{title}</div>
        {description && (
          <div className="mt-0.5 truncate text-[12px] text-text-secondary">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
