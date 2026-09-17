import { useCallback, useEffect, useState } from 'react';
import type { IndexStatus } from '@shared/types';
import { SettingsRow } from './SettingsRow';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { t, useT } from '@/i18n';

/**
 * The semantic index, said out loud.
 *
 * `getStatus`, `reindex`, `cancel`, `onProgress` and `onError` all shipped and
 * none of them had a caller, so the index was a black box: how many chunks it
 * held, which embedder was running, whether one was running at all. That last
 * one matters most — `search_code` costs ~197 tokens of definition on every
 * request and every failure path names it as the way out, and on a machine
 * with no usable embedder it answered "unavailable" forever while the reason
 * sat in `logger.warn('[index] embedder unavailable')`. It took a measurement
 * to find, because there was nothing to look at.
 *
 * Reindex is the other half: an embedder that becomes available later (a key
 * added in Providers) leaves an index that was never built, and nothing in the
 * app could ask for it.
 */
export function CodebaseIndexRow() {
  const tt = useT();
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback((): void => {
    void window.api.index
      .getStatus()
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    // Progress arrives as a broadcast; the count and the embedder do not, so a
    // finished run is followed by one more read.
    const offProgress = window.api.index.onProgress((progress) => {
      setStatus((prev) => (prev ? { ...prev, progress } : prev));
      if (progress.state !== 'running') refresh();
    });
    const offError = window.api.index.onError(setError);
    return () => {
      offProgress();
      offError();
    };
  }, [refresh]);

  const running = status?.progress.state === 'running';

  const reindex = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      await window.api.index.reindex();
      refresh();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  }, [refresh]);

  const cancel = useCallback(async (): Promise<void> => {
    try {
      await window.api.index.cancel();
      refresh();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  }, [refresh]);

  // Null status = the read has not landed yet. Saying "no embedder" then would
  // be the same mistake the composer's key chip avoids: unknown is not absent.
  //
  // An error IS the status, so it takes the line rather than sitting under the
  // label in the same muted ink as an explanation.
  const detail = error
    ? { text: error, warn: true }
    : !status
      ? null
      : !status.embedder
        ? { text: tt('settings.indexNoEmbedder'), warn: true }
        : running
          ? {
              text: t('settings.indexRunning', {
                current: status.progress.current,
                total: Math.max(status.progress.total, status.progress.current),
              }),
              warn: false,
            }
          : {
              text: t('settings.indexReady', {
                chunks: status.count,
                model: status.embedder.model,
              }),
              warn: false,
            };

  return (
    <SettingsRow
      variant="custom"
      label={tt('settings.indexLabel')}
      description={tt('settings.indexNote')}
      control={
        <div className="flex items-center gap-2">
          {detail && (
            <span
              className={
                detail.warn
                  ? 'font-mono text-[10.5px] text-[var(--warning)]'
                  : 'font-mono text-[10.5px] text-text-muted'
              }
            >
              {detail.text}
            </span>
          )}
          <button
            type="button"
            onClick={() => void (running ? cancel() : reindex())}
            disabled={!status}
            className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
          >
            {running ? tt('settings.indexCancel') : tt('settings.indexReindex')}
          </button>
        </div>
      }
    />
  );
}
