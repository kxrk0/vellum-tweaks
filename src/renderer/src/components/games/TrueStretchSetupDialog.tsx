import { useEffect, useRef, useState } from 'react';
import { Loader2, ExternalLink, ArrowRight, Check, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from '@renderer/components/ui/Dialog';
import { toast } from 'sonner';

type Stage = 'idle' | 'opening' | 'waiting' | 'ready';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called when setup completed successfully — caller should now persist the
   *  True Stretch toggle as ON. */
  onReady: () => void;
}

/**
 * Walks the user through the one-time NVIDIA Control Panel setup that
 * materializes the per-monitor scaling subkeys. We can't synthesize the
 * EDID-derived hash NVIDIA uses, but we *can* open NVCP for the user and
 * poll the registry — the moment Apply is clicked, we detect it and
 * proceed. Single button, four NVCP clicks, done.
 */
export function TrueStretchSetupDialog({
  open,
  onOpenChange,
  onReady
}: Props): JSX.Element {
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  // Reset state when the dialog reopens.
  useEffect(() => {
    if (open) {
      setStage('idle');
      setError(null);
      cancelled.current = false;
    } else {
      // Cancel any in-flight poll loop on close.
      void window.api.games.cancelTrueStretchSetup();
      cancelled.current = true;
    }
  }, [open]);

  const onStart = async (): Promise<void> => {
    setStage('opening');
    setError(null);
    cancelled.current = false;

    // Brief flash of "opening" → "waiting" so the UI feels responsive
    // even when the IPC roundtrip is fast.
    setTimeout(() => {
      if (!cancelled.current) setStage('waiting');
    }, 350);

    const result = await window.api.games.setupTrueStretch();
    if (cancelled.current) return;

    if (result.kind === 'opened-and-ready') {
      setStage('ready');
      // Hold the success state visible for a beat, then close + persist.
      setTimeout(() => {
        if (cancelled.current) return;
        onReady();
        onOpenChange(false);
      }, 1_400);
      return;
    }

    if (result.kind === 'launch-failed') {
      setStage('idle');
      setError(result.error);
      toast.error(`NVCP açılamadı: ${result.error}`);
      return;
    }

    if (result.kind === 'opened-timeout') {
      setStage('idle');
      setError(
        '90 saniye boyunca scaling kayıtları oluşmadı. NVCP\'de Apply\'a bastığından emin ol.'
      );
      return;
    }

    // 'opened-cancelled' — silent.
    setStage('idle');
  };

  const onCancel = async (): Promise<void> => {
    cancelled.current = true;
    await window.api.games.cancelTrueStretchSetup();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-[520px] overflow-hidden p-0 !bg-bg-elevated"
        style={{
          background: 'linear-gradient(180deg, #1f1f1f 0%, #161616 100%)',
          boxShadow:
            '0 32px 80px -28px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.06), inset 0 1px 0 0 rgba(255,255,255,0.04)'
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-12 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, #f5a62399, #d4d4d499, transparent)'
          }}
        />

        <div className="px-6 pt-6 pb-2">
          <DialogTitle className="font-display text-[20px]">
            True Stretch · Tek Seferlik Kurulum
          </DialogTitle>
          <DialogDescription className="mt-1 text-[12px] leading-[1.55] text-text-secondary">
            NVIDIA driver, scaling kayıtlarını ancak NVCP'de bir kez ayar
            yaptıktan sonra üretiyor. Vellum bu adımı senin için
            başlatabilir — gerisi otomatik.
          </DialogDescription>
        </div>

        <ol className="mx-6 my-4 flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-black/30 p-4">
          <Step n={1} label='NVCP açılır' active={stage !== 'idle'} done={stage === 'ready'} />
          <Step
            n={2}
            label="Sol menüde 'Adjust desktop size and position'"
            active={stage === 'waiting'}
            done={stage === 'ready'}
          />
          <Step
            n={3}
            label="Scaling sekmesinde 'Full-screen' seç + 'Override' işaretle"
            active={stage === 'waiting'}
            done={stage === 'ready'}
          />
          <Step
            n={4}
            label="Apply'a bas — Vellum gerisini hemen fark eder"
            active={stage === 'waiting'}
            done={stage === 'ready'}
          />
        </ol>

        {error && (
          <div
            className="mx-6 mb-2 rounded-lg border px-3 py-2 text-[11.5px] leading-[1.5]"
            style={{
              borderColor: 'rgba(238,0,0,0.3)',
              background: 'rgba(238,0,0,0.06)',
              color: 'var(--text-primary)'
            }}
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-border-subtle px-6 py-4">
          {stage === 'idle' && (
            <>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="vlm-outline-pill-soft inline-flex h-9 items-center rounded-xl px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:text-text-primary"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={onStart}
                className="vlm-outline-pill group/btn inline-flex h-10 items-center gap-2 rounded-xl px-4 font-mono text-[11px] font-bold uppercase tracking-[0.22em]"
              >
                <ExternalLink
                  className="h-3 w-3"
                  style={{ color: 'var(--accent-soft)' }}
                />
                <span className="aurora-text">NVCP'yi Aç</span>
                <ArrowRight
                  className="h-3 w-3 opacity-75 transition-transform duration-200 group-hover/btn:translate-x-0.5"
                  style={{ color: 'var(--gold-soft)' }}
                />
              </button>
            </>
          )}

          {(stage === 'opening' || stage === 'waiting') && (
            <>
              <span className="mr-auto inline-flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-soft" />
                {stage === 'opening'
                  ? 'NVCP açılıyor…'
                  : 'NVCP\'de Apply\'a bastığında otomatik devam ederim'}
              </span>
              <button
                type="button"
                onClick={onCancel}
                className="vlm-outline-pill-soft inline-flex h-9 items-center gap-1.5 rounded-xl px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:text-text-primary"
              >
                <X className="h-3 w-3" />
                İptal
              </button>
            </>
          )}

          {stage === 'ready' && (
            <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent-soft)]">
              <Check className="h-3.5 w-3.5" />
              Hazır — True Stretch aktif
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Step({
  n,
  label,
  active,
  done
}: {
  n: number;
  label: string;
  active: boolean;
  done: boolean;
}): JSX.Element {
  const color = done
    ? 'var(--accent-soft)'
    : active
      ? 'var(--text-primary)'
      : 'var(--text-tertiary)';
  return (
    <li
      className="flex items-baseline gap-3 text-[12px]"
      style={{ color }}
    >
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-md border font-mono text-[10px] font-bold"
        style={{
          borderColor: done
            ? 'rgba(80,227,194,0.45)'
            : active
              ? 'rgba(245,166,35,0.45)'
              : 'var(--border-subtle)',
          background: done
            ? 'rgba(80,227,194,0.12)'
            : active
              ? 'rgba(245,166,35,0.10)'
              : 'transparent'
        }}
      >
        {done ? <Check className="h-3 w-3" /> : n}
      </span>
      <span className="leading-[1.5]">{label}</span>
    </li>
  );
}
