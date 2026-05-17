import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  XCircle
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from './ui/Dialog';
import { Button } from './ui/Button';
import { cn } from '@renderer/lib/cn';
import type { RiskLevel } from '@shared/types';

export interface BulkItem {
  id: string;
  name: string;
}

export interface BulkRunResult {
  ok: boolean;
  /** Optional one-line error to surface in the failed-items list. */
  error?: string;
}

interface RiskSummary {
  safe: number;
  moderate: number;
  advanced: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Title rendered in confirm + done states. */
  title: string;
  /** Body description in confirm state. Optional. */
  description?: string;
  /** Risk distribution shown as a small grid in confirm state. */
  riskSummary?: RiskSummary;
  /** Items to walk through, in order. Snapshotted at run-start so prop
   *  changes mid-flight don't restart the loop. */
  items: BulkItem[];
  /** Called once per item; resolves with ok/error. The dialog increments
   *  progress and accumulates succeeded/failed buckets from this. */
  runItem: (item: BulkItem) => Promise<BulkRunResult>;
  /** Verb used in the primary CTA ("Uygula", "Geri al"). */
  confirmLabel?: string;
  /** Render the primary CTA as red/destructive (revert flows). */
  destructive?: boolean;
  /** Whether to offer a system restore-point checkbox in confirm state.
   *  Defaults to true when riskSummary.advanced > 0. */
  offerRestorePoint?: boolean;
  /** Used as the restore point description if checkbox is on. */
  restorePointName?: string;
  /** Optional callback after run completes — receives the summary. */
  onComplete?: (summary: { succeeded: BulkItem[]; failed: { item: BulkItem; error?: string }[] }) => void;
}

const labels: Record<RiskLevel, string> = {
  safe: 'Güvenli',
  moderate: 'Orta',
  advanced: 'İleri'
};

type Phase = 'confirm' | 'running' | 'done';

/**
 * Confirm → run → summary modal for any bulk action over a list of items.
 *
 * Replaces the old `ConfirmDialog + toast` flow used for "Önerilenleri
 * uygula" / "Hepsini geri al" — it now actually shows the user what's
 * happening in real time:
 *
 *   1. CONFIRM: title + description + risk summary + restore-point opt-in
 *   2. RUNNING: progress bar (i/total %), current item name, cancel CTA
 *   3. DONE:    succeeded count, failed list with errors, retry-failed CTA
 *
 * Cancellation is cooperative — the loop checks a ref between iterations.
 * Items already started complete; the rest are skipped and surfaced as
 * "iptal edildi" in the summary.
 */
export function BulkActionDialog({
  open,
  onOpenChange,
  title,
  description,
  riskSummary,
  items,
  runItem,
  confirmLabel = 'Uygula',
  destructive,
  offerRestorePoint,
  restorePointName,
  onComplete
}: Props) {
  const hasAdvanced = (riskSummary?.advanced ?? 0) > 0;
  const showRestoreOption = offerRestorePoint ?? hasAdvanced;

  const [phase, setPhase] = useState<Phase>('confirm');
  const [createRP, setCreateRP] = useState(hasAdvanced);
  const [snapshot, setSnapshot] = useState<BulkItem[]>([]);
  const [progressIdx, setProgressIdx] = useState(0);
  const [currentItem, setCurrentItem] = useState<BulkItem | null>(null);
  const [succeeded, setSucceeded] = useState<BulkItem[]>([]);
  const [failed, setFailed] = useState<{ item: BulkItem; error?: string }[]>([]);
  const cancelRef = useRef(false);

  // When the dialog is dismissed (only allowed in confirm/done), reset state
  // so the next open is a fresh run.
  useEffect(() => {
    if (!open) {
      setPhase('confirm');
      setSnapshot([]);
      setProgressIdx(0);
      setCurrentItem(null);
      setSucceeded([]);
      setFailed([]);
      cancelRef.current = false;
    }
  }, [open]);

  // Re-derive the restore-point default when items/risk change.
  useEffect(() => {
    if (phase === 'confirm') setCreateRP(hasAdvanced);
  }, [hasAdvanced, phase]);

  const total = phase === 'confirm' ? items.length : snapshot.length;
  const pct = total === 0 ? 0 : Math.round((progressIdx / total) * 100);

  const startRun = async (toRun: BulkItem[]) => {
    setSnapshot(toRun);
    setProgressIdx(0);
    setCurrentItem(toRun[0] ?? null);
    setSucceeded([]);
    setFailed([]);
    cancelRef.current = false;
    setPhase('running');

    if (showRestoreOption && createRP) {
      try {
        const r = await window.api.system.createRestorePoint(
          restorePointName ?? 'Vellum Tweaks'
        );
        if (r.ok) toast.success('Geri yükleme noktası oluşturuldu');
        else toast.message('Geri yükleme noktası atlandı', { description: r.message });
      } catch {
        /* keep going */
      }
    }

    const localSucceeded: BulkItem[] = [];
    const localFailed: { item: BulkItem; error?: string }[] = [];

    for (let i = 0; i < toRun.length; i++) {
      if (cancelRef.current) {
        // Mark remaining items as failed-cancelled.
        for (let j = i; j < toRun.length; j++) {
          localFailed.push({ item: toRun[j]!, error: 'İptal edildi' });
        }
        break;
      }
      const item = toRun[i]!;
      setCurrentItem(item);
      setProgressIdx(i);
      try {
        const r = await runItem(item);
        if (r.ok) {
          localSucceeded.push(item);
          setSucceeded([...localSucceeded]);
        } else {
          localFailed.push({ item, error: r.error });
          setFailed([...localFailed]);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        localFailed.push({ item, error: msg });
        setFailed([...localFailed]);
      }
      setProgressIdx(i + 1);
    }

    setCurrentItem(null);
    setPhase('done');
    onComplete?.({ succeeded: localSucceeded, failed: localFailed });
  };

  const handleConfirm = () => {
    if (items.length === 0) {
      onOpenChange(false);
      return;
    }
    void startRun(items);
  };

  const handleCancel = () => {
    cancelRef.current = true;
  };

  const handleRetryFailed = () => {
    const retryItems = failed.map((f) => f.item);
    if (retryItems.length === 0) return;
    void startRun(retryItems);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        // Don't let the user close the dialog mid-run (clicking outside,
        // pressing Esc). They have an explicit "İptal" button.
        if (phase === 'running') return;
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-w-md">
        {/* CONFIRM */}
        {phase === 'confirm' && (
          <>
            <DialogTitle className="font-display text-[18px] font-semibold tracking-tight">
              {title}
            </DialogTitle>
            {description && (
              <DialogDescription className="mt-1.5 text-[13px] leading-[1.6]">
                {description}
              </DialogDescription>
            )}

            {riskSummary && (
              <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-3">
                {(['safe', 'moderate', 'advanced'] as RiskLevel[]).map((k) => (
                  <div key={k} className="text-center">
                    <div className="text-[20px] font-semibold tracking-tight text-text-primary">
                      {riskSummary[k]}
                    </div>
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary">
                      {labels[k]}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {showRestoreOption && (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-subtle bg-bg-elevated p-3">
                <input
                  type="checkbox"
                  checked={createRP}
                  onChange={(e) => setCreateRP(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <div>
                  <div className="text-[13px] text-text-primary">
                    Önce sistem geri yükleme noktası oluştur
                  </div>
                  <div className="mt-0.5 text-[11px] text-text-secondary">
                    Sistem koruması açıksa Windows&apos;un geri yükleme özelliği için bir nokta oluşturulur.
                  </div>
                </div>
              </label>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Vazgeç
              </Button>
              <Button
                variant={destructive ? 'danger' : 'primary'}
                onClick={handleConfirm}
                disabled={items.length === 0}
              >
                {confirmLabel}
                {items.length > 0 && (
                  <span className="ml-1 rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">
                    {items.length}
                  </span>
                )}
              </Button>
            </div>
          </>
        )}

        {/* RUNNING */}
        {phase === 'running' && (
          <>
            <div className="mb-4 flex items-start gap-3">
              <div
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                style={{
                  background: 'linear-gradient(135deg, #ffffff, #d4d4d4)',
                  boxShadow:
                    '0 4px 14px -6px rgba(255,255,255,0.4), inset 0 0 0 1px rgba(255,255,255,0.6)'
                }}
              >
                <Loader2
                  className="h-5 w-5 animate-spin"
                  style={{ color: '#0a0a0a' }}
                />
              </div>
              <div className="min-w-0 flex-1">
                <DialogTitle className="font-display text-[16px] font-semibold tracking-tight">
                  {title}
                </DialogTitle>
                <p className="mt-0.5 truncate text-[12.5px] text-text-secondary">
                  {currentItem ? currentItem.name : 'Hazırlanıyor…'}
                </p>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mb-3">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-tertiary">
                <span>
                  {progressIdx} / {snapshot.length}
                </span>
                <span className="text-text-primary">%{pct}</span>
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

            {/* Live counters */}
            <div className="mb-4 flex items-center gap-3 text-[11.5px] text-text-tertiary">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3 text-success" />
                {succeeded.length} başarılı
              </span>
              {failed.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <XCircle className="h-3 w-3 text-danger" />
                  {failed.length} hata
                </span>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                onClick={handleCancel}
                disabled={cancelRef.current}
              >
                {cancelRef.current ? 'İptal ediliyor…' : 'İptal et'}
              </Button>
            </div>
          </>
        )}

        {/* DONE */}
        {phase === 'done' && (
          <>
            <div className="mb-4 flex items-start gap-3">
              <div
                className={cn(
                  'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
                  failed.length === 0 ? 'bg-[rgba(110,166,113,0.15)]' : 'bg-[rgba(212,160,91,0.15)]'
                )}
                style={{
                  border: failed.length === 0
                    ? '1px solid rgba(110,166,113,0.4)'
                    : '1px solid rgba(212,160,91,0.4)'
                }}
              >
                {failed.length === 0 ? (
                  <CheckCircle2 className="h-5 w-5 text-success" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-warning" />
                )}
              </div>
              <div>
                <DialogTitle className="font-display text-[16px] font-semibold tracking-tight">
                  {failed.length === 0 ? 'Tamamlandı' : 'Bitti — bazı kayıtlar atlandı'}
                </DialogTitle>
                <p className="mt-0.5 text-[12.5px] text-text-secondary">
                  {succeeded.length} başarılı · {failed.length} hata
                </p>
              </div>
            </div>

            {failed.length > 0 && (
              <div
                className="mb-4 max-h-48 overflow-y-auto rounded-lg border border-border-subtle bg-bg-elevated"
              >
                <ul className="divide-y divide-border-subtle">
                  {failed.map((f, i) => (
                    <li
                      key={`${f.item.id}-${i}`}
                      className="flex items-start gap-2 px-3 py-2 text-[12px]"
                    >
                      <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-danger" />
                      <div className="min-w-0">
                        <div className="truncate text-text-primary">{f.item.name}</div>
                        {f.error && (
                          <div className="mt-0.5 truncate text-[11px] text-text-tertiary">
                            {f.error}
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Kapat
              </Button>
              {failed.length > 0 && (
                <Button variant="primary" onClick={handleRetryFailed}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  Hatalıları yeniden dene ({failed.length})
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
