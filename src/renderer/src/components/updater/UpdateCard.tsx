import { useEffect, useRef, useState } from 'react';
import { openChangelog } from '@/lib/changelog-link';
import { Box, ChevronRight, Clock, Check, X, ArrowUpRight } from 'lucide-react';
import { useUpdater } from '@/stores/updater';
import { useT } from '@/i18n';
import { toast } from '@/lib/toast';
import { releaseHighlights } from '@/lib/release-highlights';

/**
 * The update announcement, bottom right (user call 2026-09-29; it sat bottom
 * left before).
 *
 * Replaces the pill that lived in the sidebar account row: an update is an
 * event, not a permanent piece of chrome, and a 13px glyph beside an email
 * address could say "there is one" but never what it was or what installing
 * would cost you.
 *
 * The shape is a card the user picked: an inset panel of what the release
 * holds, then eyebrow / title / body, then a quiet link on the left and the
 * primary action on the right, with the download ring beside it.
 *
 * Two rules the card is built around:
 *
 *  - **The action is honest about what it can do.** While nothing has been
 *    downloaded the button reads `Download`, because showing a dead `Update`
 *    would hide the only way forward behind a disabled control. Once the
 *    download starts it becomes `Update` and is DISABLED until the bytes are
 *    actually on disk — installing what you do not have is not an option the
 *    UI should appear to offer.
 *  - **Nothing here is a document.** Text selection is off and only the two
 *    controls answer a pointer; dragging a selection across an announcement
 *    is never what anyone meant, and the wash it leaves reads as a bug.
 */

/** One line in the release panel. */
export interface ReleaseHighlight {
  /** 'core' takes the lead row's emphasis. */
  kind: 'core' | 'change' | 'fix';
  label: string;
  /** How many commits/files it covers, shown in mono on the right. */
  count?: number;
}

const HIGHLIGHT_MARK = {
  core: Box,
  change: ChevronRight,
  fix: Clock,
} as const;

/**
 * Highlights come from the release notes the feed carries
 * (`releaseHighlights`); `highlights` overrides them for the bench and tests.
 * Notes without a list leave the panel saying the truth instead of showing
 * invented rows — a fabricated changelog is worse than an honest blank.
 */
export function UpdateCard({ highlights: given }: { highlights?: ReleaseHighlight[] }) {
  const tt = useT();
  const state = useUpdater((s) => s.state);
  const subscribe = useUpdater((s) => s.subscribe);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => subscribe(), [subscribe]);

  /**
   * Dev-only preview. The card only renders for a real pending update, so in a
   * dev run there is nothing to look at and no way to look at it — which is
   * exactly the position anyone iterating on it is in.
   *
   *   __vlmUpdatePreview('available' | 'downloading' | 'downloaded' | 'off')
   *
   * Stripped from a production build by the `import.meta.env.DEV` guard; it
   * writes to the same store the real updater broadcasts into, so what you see
   * is the component, not a mock of it.
   */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const preview = (mode: string, percent = 46): void => {
      const demo = { version: '0.4.3', releaseDate: new Date().toISOString() } as never;
      if (mode === 'off') useUpdater.setState({ state: { status: 'idle' } });
      else if (mode === 'available') useUpdater.setState({ state: { status: 'available', info: demo } });
      else if (mode === 'downloading')
        useUpdater.setState({
          state: { status: 'downloading', progress: { percent, transferred: 0, total: 44_900_000, bytesPerSecond: 0 } },
        });
      else if (mode === 'downloaded') useUpdater.setState({ state: { status: 'downloaded', info: demo } });
    };
    (window as unknown as { __vlmUpdatePreview?: typeof preview }).__vlmUpdatePreview = preview;
    return () => {
      delete (window as unknown as { __vlmUpdatePreview?: unknown }).__vlmUpdatePreview;
    };
  }, []);

  // An updater failure that is not about a pending update stays a toast — a
  // persistent card for "the check could not run" is a card nobody can act on.
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== 'error') return;
    const first = state.message.split('\n')[0]!.slice(0, 90);
    if (toasted.current === first) return;
    toasted.current = first;
    toast.error(tt('update.checkFailed', { message: first }));
  }, [state, tt]);

  /**
   * The version, held across the download.
   *
   * `downloading` carries progress and no `info`, so reading the version only
   * off the state made the card forget what it was fetching at exactly the
   * moment it was fetching it — the title fell back to a bare "Vellum Code"
   * and the panel lost its version chip. Caught by photographing the state.
   */
  const knownVersion = useRef('');
  // The notes ride on the same `info`, so they are held across the download too.
  const knownNotes = useRef<string | undefined>(undefined);
  if (state.status === 'available' || state.status === 'downloaded') {
    knownVersion.current = state.info.version;
    if (state.info.releaseNotes) knownNotes.current = state.info.releaseNotes;
  }
  const version = knownVersion.current;
  const highlights = given ?? releaseHighlights(knownNotes.current);

  // Dismissal is per version: hiding 0.4.3 must not hide 0.4.4 six weeks later.
  useEffect(() => {
    if (version && dismissed && dismissed !== version) setDismissed(null);
  }, [version, dismissed]);

  if (state.status !== 'available' && state.status !== 'downloading' && state.status !== 'downloaded') {
    return null;
  }
  if (version && dismissed === version) return null;

  const percent =
    state.status === 'downloading' ? Math.min(100, Math.max(0, state.progress.percent ?? 0)) : 0;
  const done = state.status === 'downloaded';
  const ringPercent = done ? 100 : percent;

  // 2πr for r = 10.5 — the ring's own circumference, so the dash offset is a
  // fraction of it rather than a magic number.
  const CIRCUMFERENCE = 2 * Math.PI * 10.5;

  const eyebrow = done ? tt('update.card.ready') : tt('update.card.available');
  const body = done
    ? tt('update.card.bodyReady')
    : state.status === 'downloading'
      ? tt('update.card.bodyDownloading')
      : tt('update.card.bodyAvailable');

  const status = installing
    ? { text: tt('update.card.statusRestarting'), kind: 'busy' as const }
    : done
      ? { text: tt('update.card.statusReady'), kind: 'done' as const }
      : state.status === 'downloading'
        ? { text: tt('update.card.statusBusy', { percent: Math.round(percent) }), kind: 'busy' as const }
        : { text: tt('update.card.statusIdle'), kind: null };

  const canAct = state.status === 'available' || done;
  const actionLabel = state.status === 'available' ? tt('update.card.download') : tt('update.btn');

  const act = (): void => {
    if (state.status === 'available') {
      void window.api.updater.download();
      return;
    }
    if (done) {
      setInstalling(true);
      void window.api.updater.installNow();
    }
  };

  return (
    <section className="vlm-update-card" role="status" aria-live="polite">
      <button
        type="button"
        className="vlm-update-close"
        aria-label={tt('update.card.dismiss')}
        onClick={() => setDismissed(version || 'pending')}
      >
        <X className="h-[11px] w-[11px]" strokeWidth={2.4} />
      </button>

      <div className="vlm-update-panel">
        <div className="vlm-update-panel-head">
          <span>{tt('update.card.whatsNew')}</span>
          {version && <span className="vlm-update-ver">{version}</span>}
        </div>
        {highlights.length > 0 ? (
          highlights.map((h, i) => {
            const Mark = HIGHLIGHT_MARK[h.kind];
            return (
              <div
                key={`${h.kind}-${h.label}`}
                className={`vlm-update-row${i === 0 ? ' is-lead' : ''}`}
              >
                <span className="vlm-update-mark">
                  <Mark className="h-[13px] w-[13px]" strokeWidth={1.9} />
                </span>
                <span className="vlm-update-label" title={h.label}>
                  {h.label}
                </span>
                {h.count !== undefined && <span className="vlm-update-count">{h.count}</span>}
              </div>
            );
          })
        ) : (
          <div className="vlm-update-row is-empty">
            <span className="vlm-update-label">{tt('update.card.noHighlights')}</span>
          </div>
        )}
      </div>

      <p className="vlm-update-eyebrow">{eyebrow}</p>
      <h2 className="vlm-update-title">{tt('update.card.title', { version: version || '' })}</h2>
      <p className="vlm-update-body">{body}</p>

      <p className={`vlm-update-status${status.kind ? ` is-${status.kind}` : ''}`}>
        <span className="vlm-update-dot" />
        <span className="vlm-update-status-text">{status.text}</span>
      </p>

      <div className="vlm-update-foot">
        <button
          type="button"
          className="vlm-update-notes"
          onClick={() => openChangelog(version || undefined)}
        >
          {tt('update.card.notes')}
          <ArrowUpRight className="h-[11px] w-[11px]" strokeWidth={2} />
        </button>

        <div className="vlm-update-foot-right">
          <span
            className={`vlm-update-ring${done ? ' is-done' : ''}${ringPercent === 0 ? ' is-idle' : ''}`}
            role="img"
            aria-label={
              done
                ? tt('update.card.statusReady')
                : tt('update.card.progress', { percent: Math.round(percent) })
            }
          >
            <svg width="26" height="26" viewBox="0 0 26 26">
              <circle className="vlm-update-track" cx="13" cy="13" r="10.5" fill="none" strokeWidth="2" />
              <circle
                className="vlm-update-fill"
                cx="13"
                cy="13"
                r="10.5"
                fill="none"
                strokeWidth="2"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={CIRCUMFERENCE * (1 - ringPercent / 100)}
              />
            </svg>
            <span className="vlm-update-check">
              <Check className="h-[11px] w-[11px]" strokeWidth={3} />
            </span>
          </span>

          <button type="button" className="vlm-update-action" disabled={!canAct || installing} onClick={act}>
            {actionLabel}
          </button>
        </div>
      </div>
    </section>
  );
}
