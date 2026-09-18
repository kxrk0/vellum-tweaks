'use client';

import { useState } from 'react';
import s from '../../styles/components/marginalia.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { BrainRing } from './BrainRing';
import { MARGINALIA, type BrainFile } from '../../content/sections';

/**
 * The one thing on this page no other tool ships.
 *
 * Deliberately not a tile in the feature grid. The grid answers "what else is
 * in here"; this answers "why this one", and a differentiator listed eighth
 * out of eight reads as an eighth-most-important feature.
 *
 * It used to argue in four stacked text blocks and a column of statistics,
 * which is the shape of a feature nobody could picture. The artifact is a set
 * of notes that point at each other and at the code underneath, so the section
 * now opens with that shape drawn — seven real files on a ring — and the prose
 * hangs off it. Hovering a part lights the files it IS, which is why the ring
 * is worth drawing at all: it is the same data, not an illustration of it.
 *
 * The rest of the argument keeps its order, because the order is the argument:
 * the anchored note first, because a reader who understands one anchored line
 * understands the feature; then what gets written; then the measurements, each
 * drawn as the length it moved; then the rule that makes a measurement mean
 * anything.
 */
export function Marginalia() {
  const [lit, setLit] = useState<ReadonlyArray<BrainFile>>([]);

  return (
    <Section id="marginalia">
      <div className={s.top}>
        <div className={s.intro}>
          <Eyebrow>{MARGINALIA.eyebrow}</Eyebrow>
          <Heading>{MARGINALIA.title}</Heading>
          <Lede>{MARGINALIA.lede}</Lede>

          {/* One real note, as it is stored on disk. The anchor is the point,
              so it is the part set in the strongest ink. */}
          <figure className={s.sample}>
            <code className={s.sampleLine}>{MARGINALIA.sample.line}</code>
            <figcaption className={s.sampleCaption}>{MARGINALIA.sample.caption}</figcaption>
          </figure>
        </div>

        <div className={s.ringWrap}>
          <BrainRing lit={lit} />
        </div>
      </div>

      <div className={s.body}>
        <dl className={s.parts}>
          {MARGINALIA.parts.map((part) => (
            <div
              key={part.name}
              className={cx(s.part, lit === part.files && s.partLit)}
              onMouseEnter={() => setLit(part.files)}
              onMouseLeave={() => setLit([])}
              onFocus={() => setLit(part.files)}
              onBlur={() => setLit([])}
              // Reachable by keyboard, because the ring is the only place the
              // file names appear and a pointer must not be the only way there.
              tabIndex={0}
            >
              <dt className={s.partName}>
                {part.name}
                <span className={s.partFiles}>{part.files.join(' · ')}</span>
              </dt>
              <dd className={s.partBody}>{part.body}</dd>
            </div>
          ))}
        </dl>

        <div className={s.side}>
          <ul className={s.numbers}>
            {MARGINALIA.numbers.map((n) => {
              const { from, to, max } = n.bar;
              return (
                <li key={n.label} className={s.number}>
                  <div className={s.numberHead}>
                    <span className={s.numberLabel}>{n.label}</span>
                    <span className={s.numberValue}>{n.value}</span>
                  </div>
                  {/* The measurement as a length. One track, the run before it
                      as a faint bar and the run after it drawn over — so a
                      number that fell and a number that rose read as different
                      events rather than as two identical statistics. */}
                  <div className={s.track} aria-hidden>
                    <span className={s.before} style={{ width: `${(from / max) * 100}%` }} />
                    <span className={s.after} style={{ width: `${(to / max) * 100}%` }} />
                  </div>
                  <p className={s.numberNote}>{n.note}</p>
                </li>
              );
            })}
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
