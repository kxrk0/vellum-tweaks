import { useEffect, useState } from 'react';
import { X, FileText, Check } from 'lucide-react';
import type { ImportCandidate } from '@shared/types';
import { toast } from '@/lib/toast';
import { t } from '@/i18n';

// Per-workspace dismissal — once the user has answered (import or skip) for a
// given root, we don't nag again on subsequent opens of the same project.
const DISMISS_KEY = 'vellum:settings-import-dismissed';

function dismissedRoots(): string[] {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function markDismissed(root: string): void {
  const set = new Set(dismissedRoots());
  set.add(root);
  localStorage.setItem(DISMISS_KEY, JSON.stringify([...set]));
}

/**
 * Codex-style "Select settings to import" prompt. Surfaces config left behind
 * by another agent app in the open workspace (today: CLAUDE.md → AGENTS.md) and
 * offers a one-click adoption into Vellum's conventions.
 */
export function SettingsImportModal({ workspaceRoot }: { workspaceRoot: string | null }) {
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOpen(false);
    if (!workspaceRoot || dismissedRoots().includes(workspaceRoot)) return;
    let cancelled = false;
    window.api.settingsImport
      .detect()
      .then((items) => {
        if (cancelled || items.length === 0) return;
        setCandidates(items);
        setChecked(new Set(items.map((i) => i.id)));
        setOpen(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  if (!open || !workspaceRoot) return null;

  const dismiss = (): void => {
    markDismissed(workspaceRoot);
    setOpen(false);
  };

  const toggle = (id: string): void => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const onContinue = async (): Promise<void> => {
    setBusy(true);
    try {
      const { applied } = await window.api.settingsImport.apply([...checked]);
      if (applied > 0) {
        toast.success(t('impmodal.importedCount', { count: applied }));
      }
    } catch {
      toast.error(t('impmodal.importFailed'));
    } finally {
      setBusy(false);
      dismiss();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 px-6"
      role="dialog"
      aria-modal="true"
      aria-label={t('impmodal.title')}
    >
      <div className="animate-rise w-full max-w-[520px] overflow-hidden rounded-2xl border border-[var(--vlm-soft-border)] bg-bg-elevated shadow-[0_24px_64px_-16px_rgba(0,0,0,0.7)]">
        <div className="flex items-start gap-3 px-5 pt-5">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
              {t('impmodal.title')}
            </h2>
            <p className="mt-1 text-[12.5px] text-text-tertiary">
              {t('impmodal.desc')}
            </p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('common.dismiss')}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-text-tertiary transition-colors hover:bg-bg-overlay hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="px-5 py-4">
          <div className="flex flex-col gap-2">
            {candidates.map((c) => {
              const on = checked.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggle(c.id)}
                  className="flex items-start gap-3 rounded-xl border border-[var(--vlm-soft-border)] bg-bg-surface px-3.5 py-3 text-left transition-colors hover:border-[var(--vlm-soft-border-hover)]"
                >
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-medium text-text-primary">{c.label}</div>
                    <div className="mt-0.5 break-all font-mono text-[11px] leading-relaxed text-text-tertiary">
                      {c.detail}
                    </div>
                  </div>
                  <span
                    className={[
                      'mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[5px] border transition-colors',
                      on
                        ? 'border-text-primary bg-text-primary text-bg-base'
                        : 'border-border-strong text-transparent',
                    ].join(' ')}
                    aria-hidden
                  >
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 pb-5">
          <button
            type="button"
            onClick={dismiss}
            disabled={busy}
            className="h-8 rounded-full px-4 text-[12px] text-text-tertiary transition-colors hover:text-text-primary disabled:opacity-50"
          >
            {t('impmodal.notNow')}
          </button>
          <button
            type="button"
            onClick={() => void onContinue()}
            disabled={busy || checked.size === 0}
            className="h-8 rounded-full bg-text-primary px-4 text-[12px] font-medium text-bg-base transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
          >
            {busy ? t('exttab.importing') : t('impmodal.continue')}
          </button>
        </div>
      </div>
    </div>
  );
}
