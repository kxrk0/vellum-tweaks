import { useEffect, useMemo, useState } from 'react';
import { Trash2, Play, Save } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Button } from '@renderer/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from '@renderer/components/ui/Dialog';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { useTweaks } from '@renderer/stores/tweaks';
import { useProfiles, type UserProfile } from '@renderer/stores/profiles';
import type { ProfileBuiltIn } from '@shared/types';

export function ProfilesPage() {
  const [builtIns, setBuiltIns] = useState<ProfileBuiltIn[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [confirmApply, setConfirmApply] = useState<{
    name: string;
    tweakIds: string[];
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<UserProfile | null>(null);

  const { byId, load, loaded, setApplied, riskCounts } = useTweaks();
  const profiles = useProfiles();

  useEffect(() => {
    if (!loaded) load();
    window.api.profiles.listBuiltIn().then(setBuiltIns).catch(() => undefined);
  }, [loaded, load]);

  const currentlyApplied = useMemo(
    () =>
      Object.values(byId)
        .filter((t) => t.applied)
        .map((t) => t.id),
    [byId]
  );

  const saveCurrent = () => {
    if (!saveName.trim()) {
      toast.error('Profile bir ad verin.');
      return;
    }
    if (currentlyApplied.length === 0) {
      toast.error('Şu anda uygulanmış tweak yok — kayıt boş olur.');
      return;
    }
    profiles.add({ name: saveName.trim(), tweakIds: currentlyApplied });
    setSaveName('');
    setSaveOpen(false);
    toast.success(`Profil kaydedildi: ${saveName}`);
  };

  const applyProfile = async (name: string, tweakIds: string[]): Promise<void> => {
    let ok = 0;
    let failed = 0;
    for (const id of tweakIds) {
      try {
        const r = await window.api.tweaks.apply(id);
        if (r.ok) {
          setApplied(id, true);
          ok += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }
    if (failed === 0) {
      toast.success(`'${name}' uygulandı (${ok} tweak)`);
    } else {
      toast.message(`'${name}' uygulandı (${ok}/${tweakIds.length})`, {
        description: `${failed} tweak başarısız oldu.`
      });
    }
  };

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={7}
          label="Profiller"
          notes={[
            `${builtIns.length} BUILT-IN`,
            `${profiles.saved.length} SAVED`,
            `${currentlyApplied.length} ACTIVE NOW`
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Profiller"
        title="bir gece."
        titleAccent="Tek tıklamayla"
        subtitle="Birkaç tweak'i bir grup olarak kaydet, tek tıkla uygula. Gaming / Verim / Gizlilik / Safe önayarlarıyla başla, kendininkini de kaydet."
        actions={
          <Button variant="primary" onClick={() => setSaveOpen(true)}>
            <Save className="h-4 w-4" />
            Şu anki durumu kaydet
          </Button>
        }
      />

      <section className="vlm-spread-in vlm-spread-in-2 mb-12">
        <ChapterDivider numeral="I" label="HAZIR SETLER" hint={`${builtIns.length} kayıt`} />
        <div className="flex flex-col gap-4">
          {builtIns.map((p) => {
            const counts = riskCounts(p.tweakIds);
            return (
              <ProfileEntry
                key={p.id}
                builtIn
                name={p.name}
                description={p.description}
                tweakCount={p.tweakIds.length}
                riskCounts={counts}
                onApply={() =>
                  setConfirmApply({ name: p.name, tweakIds: p.tweakIds })
                }
              />
            );
          })}
        </div>
      </section>

      <section className="vlm-spread-in vlm-spread-in-3">
        <ChapterDivider
          numeral="II"
          label="SENİN PROFİLLERİN"
          hint={profiles.saved.length === 0 ? 'henüz boş' : `${profiles.saved.length} kayıt`}
        />
        {profiles.saved.length === 0 ? (
          <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-14 text-center">
            Henüz kaydedilmiş profil yok — bir tweak grubu yakaladığında bu sayfada birikecek.
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {profiles.saved.map((p) => {
              const counts = riskCounts(p.tweakIds);
              return (
                <ProfileEntry
                  key={p.id}
                  builtIn={false}
                  name={p.name}
                  description={`${new Date(p.createdAt).toLocaleDateString('tr-TR')} tarihinde kaydedildi · ${p.tweakIds.length} tweak`}
                  tweakCount={p.tweakIds.length}
                  riskCounts={counts}
                  onApply={() =>
                    setConfirmApply({ name: p.name, tweakIds: p.tweakIds })
                  }
                  onDelete={() => setConfirmDelete(p)}
                />
              );
            })}
          </div>
        )}
      </section>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle className="font-display text-[18px]">
            Profili kaydet
          </DialogTitle>
          <DialogDescription className="mt-1">
            Şu an aktif olan {currentlyApplied.length} tweak bu profilde toplanır. Daha sonra tek tıkla aynı seti uygulayabilirsin.
          </DialogDescription>
          <input
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Örn. Akşam Oyun, Sabah Çalışma…"
            className="mt-4 h-11 w-full rounded-xl border border-border-default bg-bg-elevated px-4 text-[14px] text-text-primary placeholder:text-text-tertiary focus:border-accent focus:outline-none"
            autoFocus
          />
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>
              Vazgeç
            </Button>
            <Button variant="primary" onClick={saveCurrent}>
              <Save className="h-4 w-4" />
              Kaydet
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmApply !== null}
        onOpenChange={(o) => !o && setConfirmApply(null)}
        title={confirmApply ? `'${confirmApply.name}' uygulanacak` : ''}
        description={
          confirmApply
            ? `${confirmApply.tweakIds.length} tweak sırayla uygulanacak. Eklenmemiş olanlar atlanır.`
            : ''
        }
        riskSummary={confirmApply ? riskCounts(confirmApply.tweakIds) : undefined}
        confirmLabel="Uygula"
        restorePointName={
          confirmApply ? `Vellum Profile: ${confirmApply.name}` : undefined
        }
        onConfirm={() => {
          if (confirmApply) {
            void applyProfile(confirmApply.name, confirmApply.tweakIds);
          }
        }}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={confirmDelete ? `'${confirmDelete.name}' silinsin mi?` : ''}
        description="Sadece profil kaydı silinir, uygulanan tweak'ler geri alınmaz."
        confirmLabel="Sil"
        destructive
        onConfirm={() => {
          if (confirmDelete) {
            profiles.remove(confirmDelete.id);
            toast.success('Profil silindi');
          }
        }}
      />
    </PageContainer>
  );
}

/* ─── Internals ─────────────────────────────────────────────────────────── */

function ChapterDivider({
  numeral,
  label,
  hint
}: {
  numeral: string;
  label: string;
  hint: string;
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span
        className="font-mono text-[10px] font-bold uppercase tracking-[0.32em]"
        style={{ color: 'var(--gold-soft)' }}
      >
        № {numeral}
      </span>
      <span className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-secondary">
        {label}
      </span>
      <span
        aria-hidden
        className="vlm-rule-grow h-px flex-1"
        style={{
          background: 'linear-gradient(90deg, rgba(255, 255, 255, 0.55), transparent)'
        }}
      />
      <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary">
        {hint}
      </span>
    </div>
  );
}

interface ProfileEntryProps {
  builtIn: boolean;
  name: string;
  description: string;
  tweakCount: number;
  riskCounts: { safe: number; moderate: number; advanced: number };
  onApply: () => void;
  onDelete?: () => void;
}

function ProfileEntry({
  builtIn,
  name,
  description,
  tweakCount,
  riskCounts,
  onApply,
  onDelete
}: ProfileEntryProps) {
  return (
    <div
      className="vlm-bevel group relative overflow-hidden rounded-2xl border transition-colors duration-200 hover:border-border-default"
      style={{
        borderColor: 'var(--border-subtle)',
        background:
          'linear-gradient(180deg, rgba(26, 26, 26, 0.55) 0%, rgba(16, 16, 16, 1) 100%)'
      }}
    >
      {/* Top hairline accent */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-12 top-0 h-px opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.55), transparent)'
        }}
      />

      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 px-6 py-5">
        {/* Body */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-[20px] font-semibold tracking-[-0.015em] text-text-primary">
              {name}
            </h3>
            <span
              className="rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.18em] tabular-nums"
              style={
                builtIn
                  ? {
                      // Built-in profile — neutral inverted pill, same dialect
                      // as the version pill in UpdateAvailableModal.
                      background:
                        'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                      color: '#0a0a0a',
                      boxShadow:
                        '0 2px 8px -3px rgba(255,255,255,0.4), inset 0 0 0 1px rgba(255,255,255,0.55)'
                    }
                  : {
                      // User-saved profile — keep the success-green hint as
                      // the single semantic accent (matches dashboard "live"
                      // dots).
                      background: 'rgba(80,227,194,0.14)',
                      border: '1px solid rgba(80,227,194,0.45)',
                      color: '#50e3c2'
                    }
              }
            >
              {builtIn ? 'HAZIR' : 'KAYITLI'}
            </span>
          </div>
          <p className="mt-1.5 text-[13px] leading-[1.6] text-text-secondary">
            {description}
          </p>

          {/* Risk constellation */}
          <div className="mt-4 flex items-center gap-4">
            <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-tertiary">
              {tweakCount} tweak
            </span>
            <span aria-hidden className="h-px w-10 bg-border-subtle" />
            <Constellation counts={riskCounts} />
          </div>
        </div>

        {/* Action stack */}
        <div className="flex flex-col items-end gap-2">
          <Button variant="primary" size="md" onClick={onApply}>
            <Play className="h-3.5 w-3.5" />
            Uygula
          </Button>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              aria-label="Profili sil"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-default bg-bg-elevated px-2.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:border-[rgba(201,87,87,0.5)] hover:text-danger"
            >
              <Trash2 className="h-3 w-3" />
              Sil
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Constellation({
  counts
}: {
  counts: { safe: number; moderate: number; advanced: number };
}) {
  const dots: { color: string; size: number; count: number; label: string }[] = [];
  if (counts.safe > 0) {
    dots.push({
      color: 'rgba(110,166,113,0.85)',
      size: Math.min(8, 4 + counts.safe / 4),
      count: counts.safe,
      label: 'GÜVENLİ'
    });
  }
  if (counts.moderate > 0) {
    dots.push({
      color: 'rgba(212,160,91,0.85)',
      size: Math.min(8, 4 + counts.moderate / 4),
      count: counts.moderate,
      label: 'ORTA'
    });
  }
  if (counts.advanced > 0) {
    dots.push({
      color: 'rgba(201,87,87,0.85)',
      size: Math.min(8, 4 + counts.advanced / 4),
      count: counts.advanced,
      label: 'İLERİ'
    });
  }
  if (dots.length === 0) {
    return (
      <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-muted">
        risk yok
      </span>
    );
  }
  return (
    <div className="flex items-center gap-3">
      {dots.map((d) => (
        <span
          key={d.label}
          className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em]"
          style={{ color: d.color.replace(/0\.85\)$/, '1)') }}
        >
          <span
            aria-hidden
            className="rounded-full"
            style={{
              width: d.size,
              height: d.size,
              background: d.color,
              boxShadow: `0 0 6px ${d.color}`
            }}
          />
          {d.count}
        </span>
      ))}
    </div>
  );
}
