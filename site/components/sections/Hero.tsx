import { Download, ArrowRight, Check, Scale, MonitorSmartphone, Tag } from 'lucide-react';
import s from '../../styles/components/hero.module.scss';
import { cx } from '../../lib/cx';
import { ButtonLink } from '../ui/Button';
import { Shell } from '../ui/primitives';

const NOTES = [
  'Signed installer · auto-updates in-app',
  'No VSCode required',
  'Your keys stay on your machine',
] as const;

export function Hero({ version }: { version: string }) {
  return (
    <section className={s.hero} id="top">
      <div className={s.grid} aria-hidden />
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

        <a href="#features" className={s.cue}>
          See it in action
          <span className={s.cueLine} aria-hidden />
        </a>
      </Shell>
    </section>
  );
}
