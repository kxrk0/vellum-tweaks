import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useGames } from '@renderer/stores/games';

/**
 * Surfaces Boost & Play pipeline events as toasts. Mount once near the app
 * root. A single sticky toast is reused across the lifecycle of a boost so
 * the user gets a continuous progress narrative rather than a stack of
 * individual notifications.
 */
export function BoostListener(): null {
  const applyBoostEvent = useGames((s) => s.applyBoostEvent);
  const resetBoost = useGames((s) => s.resetBoost);
  const refreshDetected = useGames((s) => s.refreshDetected);
  const toastId = useRef<string | number | null>(null);

  useEffect(() => {
    const offProgress = window.api.games.onBoostProgress((e) => {
      applyBoostEvent(e);
      if (e.phase === 'starting') {
        toastId.current = toast.loading(`Boost başlıyor — 0 / ${e.total}`, {
          duration: Number.POSITIVE_INFINITY
        });
      } else if (e.phase === 'tweak-applied' && toastId.current !== null) {
        toast.loading(
          `Tweak uygulanıyor — ${e.index} / ${e.total}${e.ok ? '' : '  ⚠'}`,
          { id: toastId.current, duration: Number.POSITIVE_INFINITY }
        );
      } else if (e.phase === 'launching' && toastId.current !== null) {
        toast.loading(
          e.method === 'uri' ? 'Launcher açılıyor…' : 'Oyun başlatılıyor…',
          { id: toastId.current, duration: Number.POSITIVE_INFINITY }
        );
      } else if (e.phase === 'launched' && toastId.current !== null) {
        toast.success('Oyun başlatıldı — iyi maçlar.', {
          id: toastId.current,
          duration: 5_000
        });
        toastId.current = null;
      } else if (e.phase === 'notice') {
        // Non-fatal: don't dismiss the running progress toast.
        toast.warning(e.message, { duration: 7_000 });
      } else if (e.phase === 'error') {
        if (toastId.current !== null) toast.dismiss(toastId.current);
        toast.error(e.message);
        toastId.current = null;
        resetBoost();
      }
    });

    const offExit = window.api.games.onGameExit((e) => {
      if (e.reason === 'normal') {
        toast.message(`Oyun kapandı`, {
          description:
            e.revertedCount > 0
              ? `${e.revertedCount} tweak otomatik geri alındı.`
              : 'Tweak\'ler kalıcı, geri almak için manuel revert.'
        });
      } else if (e.reason === 'error') {
        toast.error(e.message);
      }
      resetBoost();
      void refreshDetected(false);
    });

    return () => {
      offProgress();
      offExit();
    };
  }, [applyBoostEvent, resetBoost, refreshDetected]);

  return null;
}
