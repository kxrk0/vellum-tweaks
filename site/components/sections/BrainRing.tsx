import s from '../../styles/components/brain-ring.module.scss';
import { cx } from '../../lib/cx';
import { BRAIN_FILES, type BrainFile } from '../../content/sections';

/**
 * `.vellum/brain/`, drawn.
 *
 * Seven files, every pair joined, because the thing this feature ships is not
 * a list of documents — it is a set of notes that refer to each other and to
 * the code underneath. Four stacked text blocks said that in prose and showed
 * nothing; this is the same claim as a shape.
 *
 * It holds no state. The scene above it owns one number, `--p`, the reader's
 * progress through the section, and every element here derives its own timing
 * from it in CSS: a chord's dash offset, a node's opacity, a label's. That is
 * what makes the drawing follow the scroll rather than play at it — scrubbing
 * back takes the web apart again, which an entrance animation cannot do.
 *
 * It is not decoration either: the nodes ARE the files on disk, and each note
 * beside the ring names the files it is, so a note and its nodes read the same
 * array and cannot drift into describing different things.
 */

const VIEW = 560;
const C = VIEW / 2;
const R = 186;
/** How far a label sits outside its node. */
const LABEL_GAP = 26;

/** Where in the scroll each part of the web starts drawing. The ring finishes
 *  well before the notes arrive, so the reader sees the artifact built before
 *  anything explains it. */
const CHORDS_FROM = 0.06;
const CHORDS_TO = 0.5;
const NODES_FROM = 0.02;
const NODES_TO = 0.34;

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

const POINTS = ringPoints(BRAIN_FILES.length);

const CHORDS: Array<{ key: string; d: string; a: BrainFile; b: BrainFile; start: number }> = (() => {
  const out: Array<{ key: string; d: string; a: BrainFile; b: BrainFile; start: number }> = [];
  for (let i = 0; i < POINTS.length; i++) {
    for (let j = i + 1; j < POINTS.length; j++) {
      out.push({
        key: `${i}-${j}`,
        d: chordPath(POINTS[i]!, POINTS[j]!),
        a: BRAIN_FILES[i]!,
        b: BRAIN_FILES[j]!,
        // Ordered by the first node they leave, so the web grows outward from
        // the top rather than appearing everywhere at once.
        start: 0,
      });
    }
  }
  return out.map((c, i) => ({
    ...c,
    start: CHORDS_FROM + (i / (out.length - 1)) * (CHORDS_TO - CHORDS_FROM),
  }));
})();

/** Two rim arcs carry the pulse. A dash offset repaints the whole path every
 *  frame, so two is the budget, not twenty-one. */
const PULSES = [rimPath(POINTS[0]!, POINTS[1]!), rimPath(POINTS[3]!, POINTS[4]!)];

export function BrainRing({ lit }: { lit: ReadonlyArray<BrainFile> }) {
  const anyLit = lit.length > 0;

  return (
    <svg
      className={cx(s.ring, anyLit && s.focused)}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      role="img"
      aria-label={`The seven files of .vellum/brain/: ${BRAIN_FILES.join(', ')}`}
    >
      <g>
        {CHORDS.map((c) => (
          <path
            key={c.key}
            className={cx(s.chord, (lit.includes(c.a) || lit.includes(c.b)) && s.chordLit)}
            d={c.d}
            style={{ '--start': c.start.toFixed(3) } as React.CSSProperties}
          />
        ))}
        {PULSES.map((d, i) => (
          <path key={d} className={s.pulse} d={d} style={{ animationDelay: `${i * 1.8}s` }} />
        ))}
      </g>

      {POINTS.map((p, i) => {
        const file = BRAIN_FILES[i]!;
        const at = NODES_FROM + (i / (POINTS.length - 1)) * (NODES_TO - NODES_FROM);
        const lx = C + Math.cos(p.angle) * (R + LABEL_GAP);
        const ly = C + Math.sin(p.angle) * (R + LABEL_GAP);
        const anchor =
          Math.abs(Math.cos(p.angle)) < 0.25 ? 'middle' : Math.cos(p.angle) > 0 ? 'start' : 'end';
        return (
          <g
            key={file}
            className={cx(s.node, lit.includes(file) && s.nodeLit)}
            style={{ '--at': at.toFixed(3), '--i': i } as React.CSSProperties}
          >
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
