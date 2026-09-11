import { Download, ArrowRight, Check, Scale, MonitorSmartphone, Tag, ChevronsDown } from 'lucide-react';
import s from '../../styles/components/hero.module.scss';
import { cx } from '../../lib/cx';
import { ButtonLink } from '../ui/Button';
import { Shell } from '../ui/primitives';
import { VellumField } from '../hero/VellumField';

const NOTES = [
  'Signed installer · auto-updates in-app',
  'No VSCode required',
  'Your keys stay on your machine',
] as const;

/**
 * The hero is the full viewport, and the drama is lighting rather than colour.
 *
 * The word VELLUM IS the headline, drawn as particles rather than set as type,
 * so everything else is arranged under it: the lede, the buttons, the notes,
 * down the middle.
 *
 * Because the headline is a canvas, the real one is a visually-hidden `h1`. A
 * page whose first heading exists only as pixels has no heading at all as far
 * as a screen reader or a crawler is concerned.
 *
 * The version and platform pills sit just under the nav, and they are taken out
 * of the flow to get there (user call). In the centred stack they were the one
 * thing standing between the word and the top of the frame; out of it, they can
 * be at the top AND the word can rise.
 *
 * Three backdrop layers left: a spotlight that says where to look, grain so the
 * gradients do not band, and a vignette that closes the edges. The sweeping
 * beam went by request, and the scrim went with it — the scrim was washing the
 * left of the frame, which is what made the V read dimmer than the rest of the
 * word.
 */
export function Hero({ version }: { version: string }) {
  return (
    <section className={s.hero} id="top">
      <div className={s.backdrop} aria-hidden>
        <div className={s.spot} />
        <VellumField />
        <div className={s.grain} />
        <div className={s.vignette} />
      </div>

      <div className={s.badges}>
        <span className={cx(s.pill, s.pillStrong)}>
          <Tag size={11} strokeWidth={2} aria-hidden />v{version}
        </span>
        <span className={s.pill}>
          <Scale size={11} strokeWidth={2} aria-hidden />
          MIT
        </span>
        <span className={s.pill}>
          <MonitorSmartphone size={11} strokeWidth={2} aria-hidden />
          Windows · macOS · Linux
        </span>
        </div>

      <Shell className={s.inner}>
        <h1 className={s.srOnly}>Vellum Code — an agent that shows its work</h1>

        {/* The display word is painted on the canvas behind this box. The box
            reserves its place in the flow and tells the field where to put it,
            so the copy below can never slide under the word. */}
        <div className={s.wordSlot} data-vellum-word-slot aria-hidden />

        <p className={s.lede}>
          Vellum Code reads your project, makes the change, verifies it, and reports back — with the
          whole operation visible. GUI‑first and local‑first, MCP‑native, seven providers, and a CLI
          that shares the same brain.
        </p>

        <div className={s.cta}>
          <ButtonLink href="#download">
            <Download size={15} strokeWidth={1.75} aria-hidden />
            Download for Windows
          </ButtonLink>
          <ButtonLink href="#features" weight="quiet">
            See what it does
            <ArrowRight size={15} strokeWidth={1.75} aria-hidden />
          </ButtonLink>
        </div>

        <div className={s.notes}>
          {NOTES.map((note) => (
            <span key={note} className={s.note}>
              <Check size={13} strokeWidth={2.25} aria-hidden className={s.noteIcon} />
              {note}
            </span>
          ))}
        </div>

      </Shell>

      {/* Anchored to the floor of the viewport rather than trailing the copy.
          Left in the flow it was a label and a rule sitting in an empty band,
          which read as something that had failed to load. */}
      <a href="#features" className={s.cue}>
        <span className={s.cueLabel}>See it in action</span>
        <ChevronsDown size={16} strokeWidth={1.5} aria-hidden className={s.cueIcon} />
      </a>
    </section>
  );
}
