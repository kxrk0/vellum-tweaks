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
 * Five layers, each doing one job: a spotlight that says where to look, the
 * word VELLUM as a field of particles that scatter under the pointer, a beam
 * that moves so the page is not a photograph, grain so the gradients do not
 * band and the surface has a texture, and a vignette that closes the edges. The
 * values are theme tokens (`--spot`, `--beam`, `--vignette`), because a light
 * source on paper is not the same light source as on graphite.
 *
 * The grid that used to be the first layer is gone. Two textures competing for
 * the same backdrop is one too many, and the grid was the one that said nothing
 * about this product in particular.
 */
export function Hero({ version }: { version: string }) {
  return (
    <section className={s.hero} id="top">
      <div className={s.backdrop} aria-hidden>
        <div className={s.spot} />
        <VellumField />
        <div className={s.scrim} />
        <div className={s.beam} />
        <div className={s.grain} />
        <div className={s.vignette} />
      </div>

      <Shell className={s.inner}>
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

        <h1 className={s.display}>
          An agent that <span className={s.underlined}>shows its work.</span>
        </h1>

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
