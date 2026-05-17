import { useState } from 'react';
import { FolderOpen, Plus, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from '@renderer/components/ui/Dialog';
import { Button } from '@renderer/components/ui/Button';
import { toast } from 'sonner';
import { useGames } from '@renderer/stores/games';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => void;
}

/**
 * Manual game add — user picks a profile from the curated list (so the
 * tweak set is well-defined) and browses for the game .exe. The path is
 * validated server-side in main/ipc/games.ts before being added.
 */
export function AddGameDialog({ open, onOpenChange, onAdded }: Props) {
  const profiles = useGames((s) => s.profiles);
  const detected = useGames((s) => s.detected);
  const [profileId, setProfileId] = useState('');
  const [exePath, setExePath] = useState('');
  const [busy, setBusy] = useState(false);

  // Hide profiles already in the user's library so the picker stays focused
  // on whatever is missing.
  const detectedIds = new Set(detected.map((g) => g.profileId));
  const available = profiles.filter((p) => !detectedIds.has(p.id));

  const browseExe = async () => {
    const r = await window.api.games.openExeDialog();
    if (r) setExePath(r);
  };

  const submit = async () => {
    if (!profileId) {
      toast.error('Önce bir oyun seç.');
      return;
    }
    if (!exePath) {
      toast.error('Oyun .exe dosyasını seç.');
      return;
    }
    setBusy(true);
    const r = await window.api.games.addManual({ profileId, executablePath: exePath });
    setBusy(false);
    if ('error' in r) {
      toast.error(`Eklenemedi: ${r.error}`);
      return;
    }
    toast.success(`${r.name} kütüphaneye eklendi.`);
    setProfileId('');
    setExePath('');
    onOpenChange(false);
    onAdded();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px] p-6">
        <DialogTitle className="font-display text-[18px]">
          Manuel oyun ekle
        </DialogTitle>
        <DialogDescription className="mt-1 max-w-md">
          Oyununu listede görmüyor musun? Doğru profili seç, .exe dosyasını
          göster — Boost & Play akışına eklensin.
        </DialogDescription>

        <div className="mt-5 flex flex-col gap-4">
          <div>
            <label className="mb-1.5 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--gold-soft)]">
              <span aria-hidden className="vlm-rule" />
              Oyun
            </label>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="h-10 w-full rounded-xl border border-border-default bg-bg-elevated px-3 text-[13px] text-text-primary focus:border-accent focus:outline-none"
            >
              <option value="">— Bir oyun seç —</option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.icon ? `${p.icon}  ${p.name}` : p.name}
                </option>
              ))}
            </select>
            {available.length === 0 && (
              <p className="vlm-marginalia mt-1.5">
                Tüm built-in oyunlar zaten kütüphanende.
              </p>
            )}
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--gold-soft)]">
              <span aria-hidden className="vlm-rule" />
              Executable yolu
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={exePath}
                placeholder="C:\\Path\\To\\Game.exe"
                className="h-10 flex-1 rounded-xl border border-border-default bg-bg-elevated px-3 font-mono text-[11.5px] text-text-primary focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={browseExe}
                className="vlm-outline-pill-soft inline-flex h-10 items-center gap-1.5 rounded-xl px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-secondary hover:text-text-primary"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Gözat
              </button>
            </div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" size="md" onClick={() => onOpenChange(false)}>
            Vazgeç
          </Button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="vlm-outline-pill inline-flex h-10 items-center gap-2 rounded-xl px-4 font-mono text-[11px] font-bold uppercase tracking-[0.22em]"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-soft" />
            ) : (
              <Plus className="h-3.5 w-3.5" style={{ color: 'var(--accent-soft)' }} />
            )}
            <span className="aurora-text">Ekle</span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
