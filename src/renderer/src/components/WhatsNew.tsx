import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { Sparkles, X } from 'lucide-react';
import { Dialog, DialogContent } from './ui/Dialog';
import { Button } from './ui/Button';
import { CHANGELOG, KIND_LABELS, type ChangelogEntry } from '@renderer/lib/changelog';

interface WhatsNewState {
  lastSeenVersion: string | null;
  setLastSeen: (v: string) => void;
}

const useWhatsNewStore = create<WhatsNewState>()(
  persist(
    (set) => ({
      lastSeenVersion: null,
      setLastSeen: (v) => set({ lastSeenVersion: v })
    }),
    { name: 'vellum-whats-new' }
  )
);

/**
 * Auto-shown release notes feed. The first time the user runs a version
 * with an entry in CHANGELOG, this opens with the full history visible —
 * the current version is highlighted at the top. After the user closes it,
 * we record the version so it doesn't reopen until the next update.
 */
export function WhatsNew() {
  const [open, setOpen] = useState(false);
  const [currentVersion, setCurrentVersion] = useState<string | null>(null);
  const { lastSeenVersion, setLastSeen } = useWhatsNewStore();

  useEffect(() => {
    let active = true;
    window.api.system
      .getInfo()
      .then((info) => {
        if (!active) return;
        setCurrentVersion(info.appVersion);
        if (lastSeenVersion === info.appVersion) return;
        const hasEntry = CHANGELOG.some((c) => c.version === info.appVersion);
        if (hasEntry) {
          setOpen(true);
        } else {
          setLastSeen(info.appVersion);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [lastSeenVersion, setLastSeen]);

  const dismiss = () => {
    if (currentVersion) setLastSeen(currentVersion);
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && dismiss()}>
      <DialogContent className="max-w-xl p-0">
        {/* Top hairline */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, #ffffff, #d4d4d4, transparent)'
          }}
        />

        {/* Ambient glow */}
        <div
          className="pointer-events-none absolute -inset-20 -z-10 opacity-50"
          style={{
            background:
              'radial-gradient(ellipse at top, rgba(255, 255, 255, 0.14), transparent 60%)'
          }}
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 pb-4 pt-6">
          <div className="flex items-start gap-3">
            <div
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
              style={{
                background: 'linear-gradient(135deg, #ffffff, #d4d4d4)',
                boxShadow:
                  '0 6px 24px -8px rgba(255, 255, 255, 0.45), inset 0 0 0 1px rgba(255,255,255,0.6)'
              }}
            >
              <Sparkles className="h-5 w-5" style={{ color: '#0a0a0a' }} />
            </div>
            <div>
              <div className="font-display text-[18px] font-semibold tracking-tight text-text-primary">
                Sürüm Notları
              </div>
              <p className="mt-0.5 text-[12px] text-text-secondary">
                {currentVersion ? `Şu an: v${currentVersion}` : 'Yükleniyor…'} ·{' '}
                {CHANGELOG.length} sürüm kaydı
              </p>
            </div>
          </div>
          <button
            onClick={dismiss}
            className="text-text-tertiary hover:text-text-primary"
            aria-label="Kapat"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable feed */}
        <div className="max-h-[60vh] overflow-y-auto px-6 pb-2">
          <div className="flex flex-col">
            {CHANGELOG.map((entry, idx) => (
              <ChangelogCard
                key={entry.version}
                entry={entry}
                isCurrent={entry.version === currentVersion}
                isFirst={idx === 0}
                isLast={idx === CHANGELOG.length - 1}
              />
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border-subtle px-6 py-4">
          <span className="text-[11px] text-text-tertiary">
            Yeni sürümler otomatik bildirilir.
          </span>
          <Button variant="primary" onClick={dismiss}>
            Anladım
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ChangelogCard({
  entry,
  isCurrent,
  isFirst,
  isLast
}: {
  entry: ChangelogEntry;
  isCurrent: boolean;
  isFirst: boolean;
  isLast: boolean;
}) {
  return (
    <div className="relative pb-5 pl-6">
      {/* Vertical timeline rail */}
      {!isLast && (
        <div
          className="absolute bottom-0 left-[7px] top-3 w-px"
          style={{
            background:
              'linear-gradient(180deg, rgba(255, 255, 255, 0.4) 0%, rgba(255, 255, 255, 0.05) 100%)'
          }}
        />
      )}
      {/* Timeline dot */}
      <div
        className="absolute left-0 top-1.5 h-3.5 w-3.5 rounded-full"
        style={{
          background: isCurrent
            ? 'linear-gradient(135deg, #ffffff, #d4d4d4)'
            : 'var(--bg-elevated)',
          border: isCurrent
            ? '2px solid rgba(255, 255, 255, 0.5)'
            : '2px solid var(--border-default)',
          boxShadow: isCurrent ? '0 0 12px rgba(255, 255, 255, 0.5)' : 'none'
        }}
      />

      <div className="mb-1.5 flex items-baseline gap-2">
        <span className="font-display text-[14px] font-semibold tracking-tight text-text-primary">
          v{entry.version}
        </span>
        {isCurrent && (
          <span
            className="rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider tabular-nums"
            style={{
              background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
              color: '#0a0a0a',
              boxShadow:
                '0 4px 12px -4px rgba(255,255,255,0.45), inset 0 0 0 1px rgba(255,255,255,0.55)'
            }}
          >
            Şu Anki
          </span>
        )}
        <span className="text-[11px] text-text-tertiary">{entry.date}</span>
      </div>
      <ul className="flex flex-col gap-1.5">
        {entry.highlights.map((h, idx) => {
          const kind = KIND_LABELS[h.kind];
          return (
            <li
              key={idx}
              className="flex items-start gap-2.5 text-[12.5px] leading-relaxed"
            >
              <span
                className={`mt-0.5 inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[9.5px] font-semibold uppercase tracking-wide border ${kind.className}`}
              >
                {kind.label}
              </span>
              <span
                className={isFirst ? 'text-text-primary' : 'text-text-secondary'}
              >
                {h.text}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
