import { useLivePreview } from '@/stores/live-preview';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * The eye on the composer: watch the work, or don't.
 *
 * Two strokes and a disc. The lashes this mark started with were clutter at
 * 15px (user call 2026-09-14) — the state has to read from the shape itself,
 * so it reads from the PUPIL: hollow and muted when off, filled and in full
 * ink when on. Nothing else moves, and there is no plate behind it.
 */
function WatchingEye({ on }: { on: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {/* The lid. Flatter on top than a lens shape: an eye that is attending
          to something is not wide open, it is narrowed. */}
      <path d="M1.8 10c2.4-3.5 5.1-5.2 8.2-5.2s5.8 1.7 8.2 5.2c-2.4 3.3-5.1 5-8.2 5s-5.8-1.7-8.2-5Z" />
      <circle
        className="vlm-eye-pupil"
        cx="10"
        cy="10"
        r={on ? 2.6 : 2.2}
        fill={on ? 'currentColor' : 'none'}
      />
    </svg>
  );
}

/**
 * Live preview — while a turn runs, the rail follows its newest step instead
 * of waiting to be opened. See `stores/live-preview`.
 */
export function LivePreviewToggle() {
  const tt = useT();
  const enabled = useLivePreview((s) => s.enabled);
  const toggle = useLivePreview((s) => s.toggle);

  return (
    <button
      type="button"
      className={cn('vlm-live-toggle', enabled && 'is-on')}
      onClick={toggle}
      aria-pressed={enabled}
      title={enabled ? tt('live.on') : tt('live.off')}
      aria-label={enabled ? tt('live.on') : tt('live.off')}
    >
      <WatchingEye on={enabled} />
    </button>
  );
}
