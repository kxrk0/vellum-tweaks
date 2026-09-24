import { Download, Play } from 'lucide-react';
import s from '../../styles/components/hero.module.scss';
import { ButtonLink, buttonClassName } from '../ui/Button';
import { PlayTourLink } from '../hero/PlayTourLink';
import { TurnSky } from '../sky/TurnSky';

/**
 * The first plate of the atlas: the sky, charting a turn while it runs.
 *
 * The headline is set, not drawn — the claim is the page's first heading and
 * it reads before a single star is out. It holds the lower left, the way a
 * plate's title sits in its cartouche. Beside it the plate's name, VELLUM, is
 * written in the sky's own stars, and above the name the sky charts its turns.
 *
 * The chart box and the word slot are empty on purpose. They are where the sky
 * may put a figure and the name, and the canvas reads their rects, so the CSS
 * that moves them moves what is drawn in them.
 */
export function Hero({ version }: { version: string }) {
  return (
    <section className={s.hero} id="top">
      <TurnSky />

      <div className={s.frame}>
        <div className={s.copy}>
          <h1 className={s.title}>An agent that shows its work.</h1>

          <p className={s.lede}>
            Vellum Code reads your project, makes the change, checks it and reports back, and every call it makes is
            a line you can open. One engine behind a desktop app and a CLI, on your own keys.
          </p>

          <div className={s.cta}>
            <ButtonLink href="#download">
              <Download size={15} strokeWidth={1.75} aria-hidden />
              Download for Windows
            </ButtonLink>
            <PlayTourLink className={buttonClassName('quiet')}>
              <Play size={14} strokeWidth={1.75} aria-hidden />
              Watch it work
            </PlayTourLink>
          </div>

          <p className={s.meta}>
            Version {version} for Windows, MIT licensed. No VSCode required, and nothing to sign up for.
          </p>
        </div>

        <div className={s.side}>
          <div className={s.chart} data-turn-chart aria-hidden />
          <div className={s.word} data-vellum-word aria-hidden />
          <p className={s.caption}>
            Fig. 1. A turn, charted while it runs. Each light is one call the agent made.
          </p>
        </div>
      </div>
    </section>
  );
}
