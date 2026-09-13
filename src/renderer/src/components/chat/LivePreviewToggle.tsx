import { useChat } from '@/stores/chat';
import { useLivePreview } from '@/stores/live-preview';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * The eye on the composer: watch the work, or don't.
 *
 * Three states, and each one is the shape rather than a colour:
 *
 *   off       the lid is closed — two arcs almost meeting, no pupil
 *   on        the lid opens, the iris comes up, the pupil fills
 *   watching  on, and a turn is running: the iris breathes
 *
 * The lid is one path in both states with the same command structure (M C C
 * Z), which is what lets the browser interpolate `d` — so the eye OPENS
 * rather than swapping frames. The pupil's radius and the iris' opacity ride
 * the same transition, so the three parts arrive together.
 */
function WatchingEye({ on }: { on: boolean }) {
  const lid = on
    ? 'M1.6 10C4.6 5.2 15.4 5.2 18.4 10C15.4 14.8 4.6 14.8 1.6 10Z'
    : 'M1.6 10C4.6 8.6 15.4 8.6 18.4 10C15.4 11.4 4.6 11.4 1.6 10Z';
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path className="vlm-eye-lid" d={lid} />
      {/* The iris is what makes the open eye read as an EYE and not a lens —
          it is the ring the pupil sits in. Absent when the lid is closed. */}
      <circle
        className="vlm-eye-iris"
        cx="10"
        cy="10"
        r="3.6"
        strokeWidth="1.2"
        style={{ opacity: on ? 1 : 0 }}
      />
      <circle className="vlm-eye-pupil" cx="10" cy="10" r={on ? 1.9 : 0} fill="currentColor" stroke="none" />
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
  // Only while there is something to watch. An eye that breathes at an idle
  // composer is decoration; one that breathes while the agent works is the
  // state itself.
  const busy = useChat((s) => s.busy);

  return (
    <button
      type="button"
      className={cn('vlm-live-toggle', enabled && 'is-on', enabled && busy && 'is-watching')}
      onClick={toggle}
      aria-pressed={enabled}
      title={enabled ? tt('live.on') : tt('live.off')}
      aria-label={enabled ? tt('live.on') : tt('live.off')}
    >
      <WatchingEye on={enabled} />
    </button>
  );
}
