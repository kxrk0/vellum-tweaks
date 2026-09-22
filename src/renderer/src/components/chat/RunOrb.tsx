import { useEffect, useState } from 'react';
import { ThinkingOrb, type OrbState, type OrbTheme } from 'thinking-orbs';
import { runClass, type RunClass } from '@/lib/explore-tools';
import type { ToolCallView } from '@/stores/chat';

/**
 * RunOrb — the mark a live run wears, and the one moving thing in a stretch
 * of work (user call 2026-09-22).
 *
 * The run head used to carry no state mark at all: a chevron, a sentence of
 * counts, and a red dot when something failed. Whether the stretch was still
 * being written was legible only from the sentence changing, which on a run
 * that spends eight seconds in one command is nothing at all.
 *
 * It shows WHAT IS HAPPENING NOW rather than a summary of the run: the class
 * of the call in flight picks the animation, so a stretch that reads files
 * and then writes one changes shape as it goes. A run with nothing pending
 * falls back to its last call, which is what the eye was last told.
 *
 * It renders ONLY while the run is live. A settled run's sentence already
 * says what happened, and a frozen canvas on every finished stretch would put
 * a permanent mark on every row of the transcript — motion here means work in
 * progress and nothing else.
 *
 * Decorative: `aria-hidden`, because the sentence beside it is the accessible
 * text and a canvas has nothing to add to a screen reader. Under
 * `prefers-reduced-motion` it is PAUSED rather than removed — the reader still
 * needs to know which run is the live one, and the package leaves that call to
 * its host (`paused` is a prop, not a media query it reads).
 */

/**
 * The nine shipped states, against the ten run classes this transcript knows.
 *
 * The mapping is by what the work IS, not by what it is called: the three
 * read-shaped classes share `searching` because they are one gesture to a
 * reader, and `create`/`edit` share `composing` for the same reason. The
 * package's own descriptions are what each was picked against — `searching`
 * sweeps a scan meridian, `composing` undulates a multi-band sash, `solving`
 * scrambles and clicks back, `connecting` wires a constellation.
 */
const STATE_FOR: Record<RunClass, OrbState> = {
  plan: 'solving',
  command: 'working',
  read: 'searching',
  search: 'searching',
  list: 'searching',
  create: 'composing',
  edit: 'composing',
  shot: 'shaping',
  agent: 'connecting',
  other: 'working',
};

/** Live, and subscribed — a session can change the setting without a reload. */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/**
 * The app's own theme, as the orb's palette.
 *
 * NOT `theme="auto"`, and that is the whole of why the orb was invisible on
 * first ship. `auto` looks for `data-theme="dark|light"` or a `dark`/`light`
 * class on an ancestor and otherwise falls back to the OS
 * `prefers-color-scheme` — and `appearance.ts` DELETES `data-theme` for this
 * app's dark theme (it is the bare `:root`) and writes `hc` for the
 * high-contrast one, neither of which that resolver recognises. So on a
 * machine whose OS is set to light, the orb painted dark ink onto a `#101010`
 * canvas; `hc` reached the same place from the other side, on a `#000000`
 * background.
 *
 * One source of truth: what the user picked here. `light` is the only light
 * theme this app has — dark and `hc` (`--bg-base: #000000`) both want light
 * ink.
 */
export function orbThemeFor(dataTheme: string | undefined): OrbTheme {
  return dataTheme === 'light' ? 'light' : 'dark';
}

function useOrbTheme(): OrbTheme {
  const read = (): OrbTheme => orbThemeFor(document.documentElement.dataset['theme']);
  const [theme, setTheme] = useState<OrbTheme>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/**
 * Which animation this run is wearing, or null when it is not live.
 *
 * Exported and pure so the decision can be asked a question: the component
 * around it is a canvas that only a browser can draw.
 */
export function orbStateFor(tools: readonly ToolCallView[], live: boolean): OrbState | null {
  if (!live) return null;
  const pending = [...tools]
    .reverse()
    .find((t) => t.status === 'pending' || t.status === 'running');
  const subject = pending ?? tools[tools.length - 1];
  // Live with nothing to characterise is still live — a session being opened,
  // or a run before its first call has landed. `null` here meant the caller
  // asked for a mark and got an empty box, which is the one answer a live
  // indicator must not give.
  if (!subject) return 'working';
  return STATE_FOR[runClass(subject.name)];
}

export function RunOrb({
  tools,
  live,
}: {
  tools: readonly ToolCallView[];
  live: boolean;
}): React.ReactElement | null {
  const reduced = usePrefersReducedMotion();
  const theme = useOrbTheme();
  const state = orbStateFor(tools, live);
  if (!state) return null;
  return (
    <span className="vlm-run-orb" aria-hidden>
      {/* 20 is the package's inline-text preset — its own tuning for a row of
          type, not 64 scaled down. */}
      <ThinkingOrb state={state} size={20} theme={theme} paused={reduced} />
    </span>
  );
}
