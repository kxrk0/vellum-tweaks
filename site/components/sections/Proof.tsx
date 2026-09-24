import s from '../../styles/components/proof.module.scss';
import { Leaf } from '../leaf/Leaf';
import { CountScrub } from '../motion/CountScrub';
import { MEASURED } from '../../content/sections';
type Metric = (typeof MEASURED.numbers)[number];
/** A figure as the row prints it. Mirrored in CountScrub's formatter. */
function format(m: Metric, value: number): string {
  if (m.unit === 'k') return `${value.toFixed(1)}k`;
  return String(Math.round(value));
}
/**
 * Three readings of what the project brain moved, side by side.
 *
 * Each is a figure at a quiet size, what it counts, and the change in plain
 * words — then one hairline scale with two marks on it: a ring where the run
 * without Marginalia landed and a star where the run with it did. The scroll
 * moves the star from the ring to its place while the figure counts, so the
 * change is watched rather than read. Without the scroll (no JavaScript,
 * reduced motion) the readings show the result.
 */
export function Proof() {
  return (
    <Leaf
      id="measured"
      folio="iii"
      title="Measured, not claimed."
      lede="Marginalia on, against the same model without it."
      gloss="Three of the nine tasks are controls the brain should not help with. They did not."
    >
      <CountScrub className={s.readings}>
        {MEASURED.numbers.map((m) => {
          const max = Math.max(m.from, m.to, m.of ?? 0);
          return (
            <figure key={m.label} className={s.reading} data-metric>
              <p className={s.figure}>
                <span className={s.value} data-count data-from={m.from} data-to={m.to} data-unit={m.unit}>
                  {format(m, m.to)}
                </span>
                {m.unit === 'of' && <span className={s.of}>/{m.of}</span>}
              </p>
              <figcaption className={s.caption}>
                <span className={s.label}>{m.label}</span>
                <span className={s.delta}>{m.delta}</span>
              </figcaption>
              {/* `--a` is where the run without Marginalia landed and stays;
                  `--w` is the star, which CountScrub moves from `--a` to its
                  place. Both marks and the lit span between them read them. */}
              <span
                className={s.scale}
                aria-hidden
                data-bar
                data-from={m.from / max}
                data-to={m.to / max}
                style={{ '--a': m.from / max, '--w': m.to / max } as React.CSSProperties}
              >
                <span className={s.span} />
                <span className={s.before} />
                <span className={s.after} />
              </span>
              <span className={s.model}>
                was {format(m, m.from)}
                {m.unit === 'of' ? ` of ${m.of}` : ''}, {m.model}
              </span>
            </figure>
          );
        })}
      </CountScrub>

      <p className={s.footnote}>
        Nine tasks on this repository, three runs each, from evals/BASELINE.md. A suite where every number improves
        cannot tell a real gain from an easier harness, so three of the nine are controls Marginalia should not help.
      </p>
    </Leaf>
  );
}
