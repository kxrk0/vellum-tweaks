import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from './ui/Dialog';
import { Button } from './ui/Button';
import type { RiskLevel } from '@shared/types';

interface RiskSummary {
  safe: number;
  moderate: number;
  advanced: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  riskSummary?: RiskSummary;
  confirmLabel?: string;
  destructive?: boolean;
  /** When true, show restore-point checkbox (default ON if any advanced tweak). */
  offerRestorePoint?: boolean;
  /** Used as the restore point description if checkbox is on. */
  restorePointName?: string;
  onConfirm: () => void | Promise<void>;
}

const labels: Record<RiskLevel, string> = {
  safe: 'Güvenli',
  moderate: 'Orta',
  advanced: 'İleri'
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  riskSummary,
  confirmLabel = 'Uygula',
  destructive,
  offerRestorePoint,
  restorePointName,
  onConfirm
}: Props) {
  const hasAdvanced = (riskSummary?.advanced ?? 0) > 0;
  const showRestoreOption = offerRestorePoint ?? hasAdvanced;
  const [createRP, setCreateRP] = useState(hasAdvanced);
  const [busy, setBusy] = useState(false);

  const handle = async () => {
    setBusy(true);
    try {
      if (showRestoreOption && createRP) {
        const r = await window.api.system.createRestorePoint(
          restorePointName ?? 'Vellum Tweaks'
        );
        if (r.ok) toast.success('Geri yükleme noktası oluşturuldu');
        else toast.message('Geri yükleme noktası atlandı', { description: r.message });
      }
      await onConfirm();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {riskSummary && (
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-3">
            {(['safe', 'moderate', 'advanced'] as RiskLevel[]).map((k) => (
              <div key={k} className="text-center">
                <div className="text-[20px] font-semibold tracking-tight text-text-primary">
                  {riskSummary[k]}
                </div>
                <div className="text-[11px] uppercase tracking-wide text-text-tertiary">
                  {labels[k]}
                </div>
              </div>
            ))}
          </div>
        )}

        {showRestoreOption && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded border border-border-subtle bg-bg-elevated p-3">
            <input
              type="checkbox"
              checked={createRP}
              onChange={(e) => setCreateRP(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
              disabled={busy}
            />
            <div>
              <div className="text-[13px] text-text-primary">
                Önce sistem geri yükleme noktası oluştur
              </div>
              <div className="mt-0.5 text-[11px] text-text-secondary">
                Sistem koruması açıksa Windows'un geri yükleme özelliği için bir nokta oluşturulur.
              </div>
            </div>
          </label>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            onClick={handle}
            disabled={busy}
          >
            {busy ? 'Çalışıyor…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
