import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { X } from 'lucide-react';
import { t, useT } from '@/i18n';
import { BrandMark } from '../BrandMark';

const REMARK_PLUGINS = [remarkGfm];

// Module-level open flag + broadcast so the post-onboarding FeatureTour can
// wait its turn instead of stacking on top of the changelog (the two used to
// render simultaneously on a fresh install and overlapped).
let changelogOpen = false;
export function isChangelogOpen(): boolean {
  return changelogOpen;
}
export const CHANGELOG_VISIBILITY_EVENT = 'vellum:changelog-visibility';

/**
 * Post-update changelog.
 *
 * Surfaces automatically on the first launch after an update (main decides via
 * lastSeenVersion). Also opens on demand via the `vellum:show-changelog`
 * CustomEvent — used by the command palette so the user can re-read the notes
 * any time. Closing the auto-shown variant records the version as seen so it
 * won't reappear.
 */
export function ChangelogModal() {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  // Tracks whether this open cycle was the automatic post-update one, so we
  // only mark-seen for that case (manual re-opens shouldn't change state).
  const [auto, setAuto] = useState(false);
  const tt = useT();
  // The per-version notes from main (the CHANGELOG.md section for the running
  // version) are the only source. There used to be a translated `changelog.body`
  // behind them — a full copy of one release's notes in eleven locales, for a
  // fallback that only fires in dev. It was stale in ten of them within a day
  // of every release and nothing reported it, because nobody who could read it
  // ever saw it. Release prose is written once, in the changelog.
  const body = notes || tt('changelog.noNotes');

  const close = useCallback(() => {
    if (auto) void window.api?.updater?.markChangelogSeen?.();
    setOpen(false);
    setAuto(false);
  }, [auto]);

  // Auto-check once on mount.
  useEffect(() => {
    let cancelled = false;
    void window.api?.updater
      ?.getChangelog?.()
      .then((payload) => {
        if (cancelled || !payload) return;
        if (payload.shouldShow) {
          setVersion(payload.version);
          setNotes(payload.notes);
          setAuto(true);
          setOpen(true);
        }
      })
      .catch(() => {
        /* changelog unavailable — silently skip */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Manual open via command palette / menu.
  useEffect(() => {
    function onShow(): void {
      void window.api?.updater
        ?.getChangelog?.()
        .then((payload) => {
          if (!payload) return;
          setVersion(payload.version);
          setNotes(payload.notes || t('changelog.noNotes'));
          setAuto(false);
          setOpen(true);
        })
        .catch(() => {});
    }
    window.addEventListener('vellum:show-changelog', onShow);
    return () => window.removeEventListener('vellum:show-changelog', onShow);
  }, []);

  // Keep the module flag + broadcast in sync so late subscribers (the tour)
  // can gate on it.
  useEffect(() => {
    changelogOpen = open;
    window.dispatchEvent(new CustomEvent(CHANGELOG_VISIBILITY_EVENT, { detail: open }));
    return () => {
      if (open) {
        changelogOpen = false;
        window.dispatchEvent(new CustomEvent(CHANGELOG_VISIBILITY_EVENT, { detail: false }));
      }
    };
  }, [open]);

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;

  return createPortal(
    <div
      className="vlm-changelog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('changelog.aria', { version })}
    >
      <div className="vlm-changelog-panel">
        <div className="vlm-changelog-head">
          <BrandMark size={34} />
          <div className="vlm-changelog-head-text">
            <span className="vlm-changelog-eyebrow">{t('changelog.whatsNew')}</span>
            <span className="vlm-changelog-version">Vellum Code {version}</span>
          </div>
          <button
            type="button"
            onClick={close}
            className="vlm-changelog-close"
            aria-label={t('common.close')}
          >
            <X size={14} />
          </button>
        </div>

        <div className="vlm-changelog-body">
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{body}</ReactMarkdown>
        </div>

        <div className="vlm-changelog-foot">
          <button type="button" className="vlm-changelog-cta" onClick={close}>
            {t('changelog.gotIt')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
