'use client';

import { useEffect, useRef, useState } from 'react';
import s from '../../styles/components/marginalia-stage.module.scss';
import { cx } from '../../lib/cx';
import { BrainRing } from './BrainRing';
import { MARGINALIA, type BrainFile } from '../../content/sections';

/**
 * The section's first act: the artifact being built while you scroll past it.
 *
 * Marginalia was four headings, four paragraphs and a boxed rule — a list of
 * claims about a thing, in the shape every other section on the page already
 * has. What it actually is is a set of notes that point at each other and at
 * the code underneath, written once and kept honest afterwards, and none of
 * that survives being set as body copy.
 *
 * So the scroll builds it. One number runs the whole scene: `--p`, how far
 * through the stage the reader is, published as a custom property and read by
 * every element in CSS. The web draws, the nodes arrive, then the four notes
 * come in from the margins on hairlines that reach toward the files they
 * describe, and the name lands last. Scrubbing back takes it apart again,
 * which is the difference between a scene and an entrance animation.
 *
 * Below the wide breakpoint there is no pinning and no scrubbing: the stage
 * is a normal block, `--p` is pinned to 1 by the stylesheet, and the notes are
 * a list. A scene that needs 300vh of scroll is a scene that needs a mouse.
 */

/** Where each note arrives, and which files it reaches for. */
const NOTES: ReadonlyArray<{ side: 'left' | 'right'; at: number }> = [
  { side: 'left', at: 0.42 },
  { side: 'right', at: 0.52 },
  { side: 'left', at: 0.62 },
  { side: 'right', at: 0.72 },
];

const WORDMARK_AT = 0.84;

export function MarginaliaStage() {
  const stage = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState<ReadonlyArray<BrainFile>>([]);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;

    // No scrubbing under reduced motion, and none on a narrow screen where the
    // stylesheet has already dropped the pin. The scene simply exists.
    const still = window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 1000px)');
    let frame = 0;

    const measure = () => {
      frame = 0;
      if (still.matches) {
        setProgress(1);
        return;
      }
      const rect = el.getBoundingClientRect();
      const travel = rect.height - window.innerHeight;
      if (travel <= 0) {
        setProgress(1);
        return;
      }
      const p = -rect.top / travel;
      setProgress(p < 0 ? 0 : p > 1 ? 1 : p);
    };

    const onScroll = () => {
      // One measurement per frame. Reading `getBoundingClientRect` on every
      // scroll event is a layout per event, and a trackpad sends dozens.
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    still.addEventListener('change', measure);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      still.removeEventListener('change', measure);
    };
  }, []);

  return (
    <div className={s.stage} ref={stage} style={{ '--p': progress.toFixed(4) } as React.CSSProperties}>
      <div className={s.pinned}>
        <div className={s.scene}>
          {MARGINALIA.parts.map((part, i) => {
            const note = NOTES[i]!;
            return (
              <figure
                key={part.name}
                className={cx(s.note, note.side === 'left' ? s.left : s.right)}
                style={{ '--at': note.at.toFixed(3) } as React.CSSProperties}
                onMouseEnter={() => setLit(part.files)}
                onMouseLeave={() => setLit([])}
                onFocus={() => setLit(part.files)}
                onBlur={() => setLit([])}
                tabIndex={0}
              >
                {/* The hairline reaches from the note toward the files it is
                    about. It is the whole reason the notes sit in the margins
                    rather than under the drawing. */}
                <span className={s.leader} aria-hidden />
                <figcaption className={s.noteHead}>
                  <span className={s.noteName}>{part.name}</span>
                  <span className={s.noteFiles}>{part.files.join(' · ')}</span>
                </figcaption>
                <p className={s.noteBody}>{part.body}</p>
              </figure>
            );
          })}

          <div className={s.ringSlot}>
            <BrainRing lit={lit} />
          </div>

          <p className={s.wordmark} style={{ '--at': String(WORDMARK_AT) } as React.CSSProperties}>
            Marginalia
          </p>
        </div>
      </div>
    </div>
  );
}
