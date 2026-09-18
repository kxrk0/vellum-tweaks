'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import s from '../../styles/components/brain-ring.module.scss';
import { cx } from '../../lib/cx';
import { BRAIN_FILES, type BrainFile } from '../../content/sections';

/**
 * `.vellum/brain/`, drawn.
 *
 * Seven files, every pair joined, because the thing this feature ships is not
 * a list of documents — it is a set of notes that refer to each other and to
 * the code underneath. A stack of four text blocks said that in prose and
 * showed nothing; this is the same claim as a shape.
 *
 * It is not decoration: the nodes ARE the files on disk, and the parts listed
 * beside it name which ones they are, so hovering a part lights exactly its
 * own nodes. The diagram and the prose cannot drift into describing different
 * things, because they read the same array.
 *
 * Motion is one authored moment — the web draws itself once, when the section
 * arrives — plus a slow pulse travelling the rim afterwards. Under
 * `prefers-reduced-motion` the drawing lands finished and the pulse never
 * starts.
 */

const VIEW = 560;
const C = VIEW / 2;
const R = 186;
/** How far a label sits outside its node. */
const LABEL_GAP = 26;

interface Point {
  x: number;
  y: number;
  angle: number;
}

function ringPoints(count: number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    return { x: C + Math.cos(angle) * R, y: C + Math.sin(angle) * R, angle };
  });
}

/** A chord through the middle: every file can reach every other one. */
function chordPath(a: Point, b: Point): string {
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${C} ${C} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

/** A rim arc — the control point is the midpoint pulled slightly inward, so
 *  the travelling pulse hugs the ring instead of crossing its middle. */
function rimPath(a: Point, b: Point): string {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const k = 0.22;
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${(mx + (C - mx) * k).toFixed(1)} ${(
    my +
    (C - my) * k
  ).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

export function BrainRing({ lit }: { lit: ReadonlyArray<BrainFile> }) {
  const ref = useRef<SVGSVGElement>(null);
  const [drawn, setDrawn] = useState(false);

  // The web draws once, when it arrives. An animation that replays on every
  // scroll past is a page fidgeting at you.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDrawn(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setDrawn(true);
          io.disconnect();
        }
      },
      { rootMargin: '-10% 0px -20% 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const points = useMemo(() => ringPoints(BRAIN_FILES.length), []);
  const chords = useMemo(() => {
    const out: Array<{ key: string; d: string; a: BrainFile; b: BrainFile }> = [];
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        out.push({
          key: `${i}-${j}`,
          d: chordPath(points[i]!, points[j]!),
          a: BRAIN_FILES[i]!,
          b: BRAIN_FILES[j]!,
        });
      }
    }
    return out;
  }, [points]);

  // Two rim arcs carry the pulse. A dash offset repaints the whole path every
  // frame, so two is the budget, not seven.
  const pulses = useMemo(
    () => [rimPath(points[0]!, points[1]!), rimPath(points[3]!, points[4]!)],
    [points]
  );

  const isLit = (f: BrainFile) => lit.includes(f);
  const anyLit = lit.length > 0;

  return (
    <svg
      ref={ref}
      className={cx(s.ring, drawn && s.drawn, anyLit && s.focused)}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      role="img"
      aria-label={`The seven files of .vellum/brain/: ${BRAIN_FILES.join(', ')}`}
    >
      <g className={s.web}>
        {chords.map((c, i) => (
          <path
            key={c.key}
            className={cx(s.chord, (isLit(c.a) || isLit(c.b)) && s.chordLit)}
            d={c.d}
            // The web draws outward from the top node rather than all at once,
            // which is the difference between a thing being built and a thing
            // being switched on.
            style={{ transitionDelay: `${(i % 7) * 90}ms` }}
          />
        ))}
        {pulses.map((d, i) => (
          <path key={d} className={s.pulse} d={d} style={{ animationDelay: `${i * 1.9}s` }} />
        ))}
      </g>

      {points.map((p, i) => {
        const file = BRAIN_FILES[i]!;
        const on = isLit(file);
        const lx = C + Math.cos(p.angle) * (R + LABEL_GAP);
        const ly = C + Math.sin(p.angle) * (R + LABEL_GAP);
        const anchor =
          Math.abs(Math.cos(p.angle)) < 0.25 ? 'middle' : Math.cos(p.angle) > 0 ? 'start' : 'end';
        return (
          <g key={file} className={cx(s.node, on && s.nodeLit)} style={{ '--i': i } as React.CSSProperties}>
            <circle className={s.halo} cx={p.x} cy={p.y} r={11} />
            <circle className={s.dot} cx={p.x} cy={p.y} r={4.5} />
            <text className={s.label} x={lx} y={ly + 5} textAnchor={anchor}>
              {file}
            </text>
          </g>
        );
      })}

      {/* The name of the thing, inside the thing. It needs its own ground:
          twenty-one chords cross the middle, and 11px of mono laid over them
          was illegible. */}
      <circle className={s.centreGround} cx={C} cy={C} r={52} />
      <text className={s.centre} x={C} y={C + 4} textAnchor="middle">
        .vellum/brain/
      </text>
    </svg>
  );
}
