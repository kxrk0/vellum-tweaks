import { useEffect, useState } from 'react';
import {
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  ArrowRight,
  X,
  AlertTriangle
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from './ui/Dialog';
import { Button } from './ui/Button';
import { findEntry, KIND_LABELS } from '@renderer/lib/changelog';
import { useSettings } from '@renderer/stores/settings';
import { useUpdate } from '@renderer/stores/update';

/**
 * Cold-start update modal. The modal's content (prompt → progress → done →
 * error) is driven by the shared update store, so dismissing it leaves the
 * Settings page able to surface the same update via a persistent card.
 */
export function UpdateAvailableModal() {
  const phase = useUpdate((s) => s.phase);
  const newVersion = useUpdate((s) => s.newVersion);
  const percent = useUpdate((s) => s.percent);
  const errorMessage = useUpdate((s) => s.errorMessage);
  const modalShown = useUpdate((s) => s.modalShown);
  const setAvailable = useUpdate((s) => s.setAvailable);
  const setDownloading = useUpdate((s) => s.setDownloading);
  const setDownloaded = useUpdate((s) => s.setDownloaded);
  const setInstalling = useUpdate((s) => s.setInstalling);
  const setError = useUpdate((s) => s.setError);
  const closeModal = useUpdate((s) => s.closeModal);

  const [currentVersion, setCurrentVersion] = useState<string | null>(null);

  useEffect(() => {
    window.api.system
      .getInfo()
      .then((info) => setCurrentVersion(info.appVersion))
      .catch(() => undefined);
  }, []);

  // Bridge main-process update events into the store. Cold-start (`isInitial`)
  // events open the modal automatically; running-session events update the
  // store silently so the Settings card surfaces them.
  useEffect(() => {
    return window.api.updates.onEvent((e) => {
      switch (e.type) {
        case 'available': {
          // The auto-updater re-emits `update-available` on every poll while
          // an update is pending install. If we've already moved past the
          // prompt for THIS version, ignore the duplicate — otherwise the
          // user gets bounced back from "Yeniden başlat" to "Şimdi güncelle"
          // mid-install and double-clicks to make it work.
          const cur = useUpdate.getState();
          if (
            cur.newVersion === (e.version ?? null) &&
            (cur.phase === 'downloading' ||
              cur.phase === 'downloaded' ||
              cur.phase === 'installing')
          ) {
            return;
          }
          if (!useSettings.getState().autoUpdate && !e.isInitial) return;
          setAvailable(e.version ?? null, e.isInitial === true);
          break;
        }
        case 'downloading':
          setDownloading(typeof e.percent === 'number' ? e.percent : 0);
          break;
        case 'downloaded':
          setDownloaded(e.version ?? null);
          break;
        case 'error':
          setError(e.message ?? 'Bilinmeyen hata');
          break;
        default:
          break;
      }
    });
  }, [setAvailable, setDownloading, setDownloaded, setError]);

  const open = phase !== 'idle' && modalShown;

  const onDownload = () => {
    setDownloading(0);
    void window.api.updates.downloadNow();
  };
  const onInstall = () => {
    // Flip to 'installing' immediately so the button shows a spinner and
    // any racing 'available' re-emit can't pull us back to the prompt.
    setInstalling();
    void window.api.updates.installNow();
  };
  const onRetry = () => {
    setDownloading(0);
    void window.api.updates.downloadNow();
  };

  const entry = newVersion ? findEntry(newVersion) : undefined;
  const pct = Math.round(percent);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        // Block closing while download or install is in flight.
        if (!v && phase !== 'downloading' && phase !== 'installing') closeModal();
      }}
    >
      <DialogContent className="max-w-lg">
        <div
          className="pointer-events-none absolute inset-x-12 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.32), rgba(255, 255, 255, 0.32), transparent)'
          }}
        />
        <div
          className="pointer-events-none absolute -inset-16 -z-10 opacity-40"
          style={{
            background:
              'radial-gradient(ellipse at top, rgba(255, 255, 255, 0.10), transparent 60%)'
          }}
        />

        <div className="mb-5 flex items-start justify-between">
          <div className="flex items-start gap-3">
            <div
              className="grid h-10 w-10 place-items-center rounded-xl"
              style={{
                background: 'linear-gradient(135deg, #ffffff, #d4d4d4)',
                boxShadow:
                  '0 6px 24px -8px rgba(255, 255, 255, 0.4), inset 0 0 0 1px rgba(255,255,255,0.08)'
              }}
            >
              {/* Tile is white-gradient regardless of phase — every icon
                  here renders against light, so they all need a dark
                  contrast colour. */}
              {phase === 'error' ? (
                <AlertTriangle className="h-5 w-5" style={{ color: '#0a0a0a' }} />
              ) : phase === 'installing' ? (
                <Loader2 className="h-5 w-5 animate-spin" style={{ color: '#0a0a0a' }} />
              ) : phase === 'downloaded' ? (
                <RefreshCw className="h-5 w-5" style={{ color: '#0a0a0a' }} />
              ) : (
                <Sparkles className="h-5 w-5" style={{ color: '#0a0a0a' }} />
              )}
            </div>
            <div>
              <DialogTitle className="font-display text-[18px] font-semibold tracking-tight">
                {phase === 'installing'
                  ? 'Yeniden başlatılıyor…'
                  : phase === 'downloaded'
                  ? 'Güncelleme hazır'
                  : phase === 'error'
                  ? 'Güncelleme hatası'
                  : 'Yeni sürüm bulundu'}
              </DialogTitle>
              <DialogDescription className="mt-0.5">
                {phase === 'installing'
                  ? 'Vellum kapanıp installer başlatılıyor. Birkaç saniye sürebilir.'
                  : phase === 'downloaded'
                  ? 'Yeni sürüm yüklendi. Yeniden başlatmak ister misiniz?'
                  : phase === 'error'
                  ? 'İndirme tamamlanamadı. Tekrar deneyebilirsiniz.'
                  : 'Vellum Tweaks için bir güncelleme yayında.'}
              </DialogDescription>
            </div>
          </div>
          {phase !== 'downloading' && phase !== 'installing' && (
            <button
              onClick={() => closeModal()}
              className="text-text-tertiary hover:text-text-primary"
              aria-label="Kapat"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {phase !== 'error' && (
          <div
            className="mb-5 overflow-hidden rounded-xl border border-border-subtle bg-bg-elevated"
          >
            {/* Top hairline highlight — gives the card a quiet sheen,
                same convention as the modal's own top edge. */}
            <div
              aria-hidden
              className="h-px"
              style={{
                background:
                  'linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent)'
              }}
            />
            <div className="p-4">
              {/* Version diff row — current is small/muted on the left,
                  arrow gestures forward, new version is the heavy element. */}
              <div className="mb-3 flex items-center justify-center gap-3 font-mono">
                <div className="flex flex-col items-end leading-tight">
                  <span className="text-[9px] uppercase tracking-[0.18em] text-text-muted">
                    Mevcut
                  </span>
                  <span className="mt-0.5 rounded-md bg-bg-base px-2 py-0.5 text-[12.5px] tabular-nums text-text-tertiary">
                    v{currentVersion ?? '—'}
                  </span>
                </div>

                <ArrowRight
                  className="h-4 w-4 shrink-0 text-text-tertiary update-arrow-pulse"
                />

                <div className="flex flex-col items-start leading-tight">
                  <span className="text-[9px] uppercase tracking-[0.18em] text-text-secondary">
                    Yeni
                  </span>
                  <span
                    className="mt-0.5 rounded-md px-2.5 py-1 text-[14.5px] font-semibold tabular-nums update-version-pill"
                    style={{
                      background:
                        'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                      color: '#0a0a0a',
                      boxShadow:
                        '0 6px 18px -6px rgba(255,255,255,0.55), inset 0 0 0 1px rgba(255,255,255,0.65)',
                      letterSpacing: '-0.01em'
                    }}
                  >
                    v{newVersion ?? '—'}
                  </span>
                </div>
              </div>

              {entry && (
                <ul className="flex flex-col gap-2">
                  {entry.highlights.slice(0, 4).map((h, idx) => {
                    const kind = KIND_LABELS[h.kind];
                    return (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-text-primary"
                      >
                        <span
                          className={`mt-0.5 inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[9.5px] font-semibold uppercase tracking-wide border ${kind.className}`}
                        >
                          {kind.label}
                        </span>
                        <span>{h.text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {phase === 'downloading' && (
          <div className="mb-5">
            <div className="mb-2 flex items-center justify-between text-[12px] text-text-secondary">
              <span>İndiriliyor…</span>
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

        {phase === 'error' && errorMessage && (
          <div className="mb-5 rounded-lg border border-[rgba(201,87,87,0.3)] bg-[rgba(201,87,87,0.08)] p-3 text-[12px] text-text-primary">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          {phase === 'available' && (
            <>
              <Button variant="ghost" onClick={() => closeModal()}>
                Sonra
              </Button>
              <Button variant="primary" size="lg" onClick={onDownload}>
                <Download className="h-4 w-4" />
                Şimdi güncelle
              </Button>
            </>
          )}
          {phase === 'downloading' && (
            <span className="text-[11.5px] text-text-tertiary">
              Uygulamayı kullanmaya devam edebilirsiniz.
            </span>
          )}
          {phase === 'downloaded' && (
            <>
              <Button variant="ghost" onClick={() => closeModal()}>
                Sonra
              </Button>
              <Button variant="primary" size="lg" onClick={onInstall}>
                <RefreshCw className="h-4 w-4" />
                Şimdi yeniden başlat
              </Button>
            </>
          )}
          {phase === 'installing' && (
            <Button variant="primary" size="lg" disabled>
              <Loader2 className="h-4 w-4 animate-spin" />
              Yeniden başlatılıyor…
            </Button>
          )}
          {phase === 'error' && (
            <>
              <Button variant="ghost" onClick={() => closeModal()}>
                Kapat
              </Button>
              <Button variant="primary" onClick={onRetry}>
                <RefreshCw className="h-4 w-4" />
                Tekrar dene
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
