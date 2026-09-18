import s from '../../styles/components/marginalia.module.scss';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { MarginaliaStage } from './MarginaliaStage';
import { MARGINALIA } from '../../content/sections';

/**
 * The one thing on this page no other tool ships.
 *
 * Deliberately not a tile in the feature grid. The grid answers "what else is
 * in here"; this answers "why this one", and a differentiator listed eighth
 * out of eight reads as an eighth-most-important feature.
 *
 * Three acts, and the first one is the artifact rather than a claim about it.
 * `MarginaliaStage` builds `.vellum/brain/` while you scroll past — the web
 * draws, the four notes arrive on hairlines from the margins, the name lands
 * last. Then the anchored line, because a reader who takes in one anchored
 * note has the whole feature. Then the measurements, each drawn as the length
 * it moved, and the rule that makes a measurement mean anything.
 *
 * Nothing here is in a box. The section used to carry four headed paragraphs
 * and a bordered card, which is the shape of every other section on the page
 * and the wrong shape for the one thing that is not like them.
 */
export function Marginalia() {
  return (
    <Section id="marginalia">
      <div className={s.head}>
        <Eyebrow>{MARGINALIA.eyebrow}</Eyebrow>
        <Heading>{MARGINALIA.title}</Heading>
        <Lede>{MARGINALIA.lede}</Lede>
      </div>

      <MarginaliaStage />

      <div className={s.evidence}>
        {/* One real note, as it is stored on disk. The anchor is the point, so
            it is the part set in the strongest ink. */}
        <figure className={s.sample}>
          <code className={s.sampleLine}>{MARGINALIA.sample.line}</code>
          <figcaption className={s.sampleCaption}>{MARGINALIA.sample.caption}</figcaption>
        </figure>

        <ul className={s.numbers}>
          {MARGINALIA.numbers.map((n) => {
            const { from, to, max } = n.bar;
            return (
              <li key={n.label} className={s.number}>
                <div className={s.numberHead}>
                  <span className={s.numberLabel}>{n.label}</span>
                  <span className={s.numberValue}>{n.value}</span>
                </div>
                {/* The measurement as a length: the run before above the run
                    after. Stacked on one track the longer bar simply covered
                    the shorter one, so a number that rose showed one bar and
                    one that fell to zero showed none. */}
                <div className={s.track} aria-hidden>
                  <span className={s.before} style={{ width: `${(from / max) * 100}%` }} />
                  <span className={s.after} style={{ width: `${(to / max) * 100}%` }} />
                </div>
                <p className={s.numberNote}>{n.note}</p>
              </li>
            );
          })}
        </ul>
      </div>

      {/* The rule the whole feature stands on. A pull quote, not a card — it is
          the section's closing sentence, and boxing it made it look like one
          more thing in a list of things. */}
      <blockquote className={s.anchoring}>
        <p className={s.anchoringTitle}>{MARGINALIA.anchoring.title}</p>
        <p className={s.anchoringBody}>{MARGINALIA.anchoring.body}</p>
      </blockquote>
    </Section>
  );
}
