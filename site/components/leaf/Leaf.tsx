import s from '../../styles/components/leaf.module.scss';
import { cx } from '../../lib/cx';
import { RulingStar } from './RulingStar';

/**
 * A leaf of the manuscript — the page's one structural unit below the hero.
 *
 * The product is called Vellum and its notes are called Marginalia, so the
 * page is set the way that name means it: a ruled leaf with a real margin, a
 * folio number, and glosses written in the margin beside the text they belong
 * to. The margin is not decoration — it is where the page keeps the remarks
 * that would otherwise be parentheses in the prose.
 *
 * The ruling (the vertical hairline between margin and text) and the rule
 * above each leaf are the only ornament. Everything else is type — and the
 * star that rides the ruling as the leaf is read (RulingStar).
 *
 * Below `$bp-wide` there is no margin column: the folio and the gloss run
 * above the text, in that order, because a 170px margin on a phone is a
 * gutter, not a margin.
 */
export function Leaf({
  id,
  folio,
  title,
  lede,
  gloss,
  plate,
  dropcap = false,
  flush = false,
  children,
}: {
  id?: string;
  /** The leaf's number, set as a folio: `i`, `ii`, `iii`. */
  folio: string;
  title: React.ReactNode;
  lede?: React.ReactNode;
  /** The marginal note, beside the title. */
  gloss?: React.ReactNode;
  /** A figure, run across the whole leaf rather than inside the text block. */
  plate?: React.ReactNode;
  /** The opening leaf takes a drop cap; the rest do not, or it is a pattern. */
  dropcap?: boolean;
  /** The first leaf after the hero has no rule above it — the sky is its rule. */
  flush?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section id={id} className={cx(s.leaf, flush && s.flush)}>
      <div className={s.grid}>
        <aside className={s.margin} aria-hidden>
          <span className={s.folio}>f. {folio}</span>
          {gloss && <p className={s.gloss}>{gloss}</p>}
        </aside>

        <div className={s.text}>
          <RulingStar />
          <h2 className={s.title}>{title}</h2>
          {lede && <p className={cx(s.lede, dropcap && s.dropcap)}>{lede}</p>}
          {children}
        </div>

        {plate && <div className={s.plate}>{plate}</div>}
      </div>
    </section>
  );
}
