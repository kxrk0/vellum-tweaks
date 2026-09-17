import s from '../../styles/components/marginalia.module.scss';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { MARGINALIA } from '../../content/sections';

/**
 * The one thing on this page no other tool ships.
 *
 * Deliberately not a tile in the feature grid. The grid answers "what else is
 * in here"; this answers "why this one", and a differentiator listed eighth
 * out of eight reads as an eighth-most-important feature.
 *
 * The shape follows the argument: the note itself first, because a reader who
 * understands one anchored line understands the whole feature; then what gets
 * written, then the measurements, then the rule that makes the measurements
 * mean anything. Numbers get the mono face and their own provenance line —
 * a benchmark without the run behind it is a slogan.
 */
export function Marginalia() {
  return (
    <Section id="marginalia">
      <div className={s.head}>
        <Eyebrow>{MARGINALIA.eyebrow}</Eyebrow>
        <Heading>{MARGINALIA.title}</Heading>
        <Lede>{MARGINALIA.lede}</Lede>
      </div>

      {/* One real note, as it is stored on disk. */}
      <figure className={s.sample}>
        <code className={s.sampleLine}>{MARGINALIA.sample.line}</code>
        <figcaption className={s.sampleCaption}>{MARGINALIA.sample.caption}</figcaption>
      </figure>

      <div className={s.body}>
        <dl className={s.parts}>
          {MARGINALIA.parts.map((part) => (
            <div key={part.name} className={s.part}>
              <dt className={s.partName}>{part.name}</dt>
              <dd className={s.partBody}>{part.body}</dd>
            </div>
          ))}
        </dl>

        <div className={s.side}>
          <ul className={s.numbers}>
            {MARGINALIA.numbers.map((n) => (
              <li key={n.label} className={s.number}>
                <span className={s.numberValue}>{n.value}</span>
                <span className={s.numberLabel}>{n.label}</span>
                <span className={s.numberNote}>{n.note}</span>
              </li>
            ))}
          </ul>

          <div className={s.anchoring}>
            <h3 className={s.anchoringTitle}>{MARGINALIA.anchoring.title}</h3>
            <p className={s.anchoringBody}>{MARGINALIA.anchoring.body}</p>
          </div>
        </div>
      </div>
    </Section>
  );
}
