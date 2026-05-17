import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useSettings } from '@renderer/stores/settings';
import { useUpdate } from '@renderer/stores/update';

/**
 * Toast-based notifier for the running session.
 *
 * The cold-start modal (UpdateAvailableModal) and the persistent Settings
 * card both consume the shared `useUpdate` store. This component only
 * surfaces toasts for events that happen *while the app is already running*
 * — periodic poll and window-focus checks. The very first 'available' event
 * of a session belongs to the modal and is suppressed here.
 */
export function UpdateListener() {
  const promptedVersion = useRef<string | null>(null);
  const downloadToastId = useRef<string | number | null>(null);
  const initialEventConsumed = useRef(false);

  useEffect(() => {
    const off = window.api.updates.onEvent((e) => {
      switch (e.type) {
        case 'available': {
          if (e.isInitial) {
            // The modal owns this. Track that we've seen the initial
            // event so subsequent re-emits of the same version don't
            // trigger duplicate toasts.
            initialEventConsumed.current = true;
            promptedVersion.current = e.version ?? null;
            return;
          }
          if (!useSettings.getState().autoUpdate) return;
          const v = e.version ?? 'yeni';
          if (promptedVersion.current === v) return;
          // If the modal is already past the prompt for this version,
          // suppress the toast — the modal is the source of truth.
          const updState = useUpdate.getState();
          if (
            updState.newVersion === v &&
            (updState.phase === 'downloading' ||
              updState.phase === 'downloaded' ||
              updState.phase === 'installing')
          ) {
            promptedVersion.current = v;
            return;
          }
          promptedVersion.current = v;

          toast(`Yeni sürüm hazır: v${v}`, {
            description:
              'Şimdi indirilsin mi? Uygulamayı kullanmaya devam edebilirsiniz.',
            duration: Number.POSITIVE_INFINITY,
            action: {
              label: 'İndir',
              onClick: () => {
                void window.api.updates.downloadNow();
              }
            },
            cancel: {
              label: 'Şimdi değil',
              onClick: () => undefined
            }
          });
          break;
        }

        case 'downloading': {
          // If the cold-start modal handled this update, it's already
          // showing inline progress — don't double up with a toast.
          if (initialEventConsumed.current) return;
          // Otherwise, also suppress if the Settings card is the source
          // of truth (modalShown is false but phase != 'idle').
          const updState = useUpdate.getState();
          if (updState.phase !== 'idle' && !updState.modalShown && initialEventConsumed.current) {
            return;
          }

          const pct = typeof e.percent === 'number' ? Math.round(e.percent) : 0;
          if (downloadToastId.current === null) {
            downloadToastId.current = toast.loading(`İndiriliyor… %${pct}`, {
              duration: Number.POSITIVE_INFINITY
            });
          } else {
            toast.loading(`İndiriliyor… %${pct}`, {
              id: downloadToastId.current,
              duration: Number.POSITIVE_INFINITY
            });
          }
          break;
        }

        case 'downloaded': {
          if (initialEventConsumed.current) return;
          if (downloadToastId.current !== null) {
            toast.dismiss(downloadToastId.current);
            downloadToastId.current = null;
          }
          toast.success(
            `Güncelleme indirildi${e.version ? `: v${e.version}` : ''}`,
            {
              description: 'Uygulamayı yeniden başlattığınızda yüklenir.',
              duration: Number.POSITIVE_INFINITY,
              action: {
                label: 'Şimdi yeniden başlat',
                onClick: () => {
                  void window.api.updates.installNow();
                }
              },
              cancel: { label: 'Sonra', onClick: () => undefined }
            }
          );
          break;
        }

        case 'error': {
          if (initialEventConsumed.current) return;
          if (downloadToastId.current !== null) {
            toast.dismiss(downloadToastId.current);
            downloadToastId.current = null;
          }
          promptedVersion.current = null;
          toast.error(`Güncelleme hatası: ${e.message ?? 'bilinmeyen'}`);
          break;
        }

        case 'not-available':
        case 'checking':
        default:
          break;
      }
    });
    return off;
  }, []);

  return null;
}
