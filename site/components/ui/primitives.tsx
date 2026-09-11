import s from '../../styles/components/primitives.module.scss';
import { cx } from '../../lib/cx';

/**
 * The page's structural vocabulary.
 *
 * Five pieces, because five is what the sections actually need. Anything one
 * section wants and no other does belongs to that section, not here — a shared
 * primitive earns its place on the second real use.
 */

export function Shell({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx(s.shell, className)}>{children}</div>;
}

export function Section({
  id,
  flush = false,
  children,
}: {
  id?: string;
  /** The first section after the hero has no rule above it. */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className={cx(s.section, flush && s.flush)}>
      <Shell>{children}</Shell>
    </section>
  );
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <span className={s.eyebrow}>{children}</span>;
}

export function Heading({ children, as: Tag = 'h2' }: { children: React.ReactNode; as?: 'h1' | 'h2' | 'h3' }) {
  return <Tag className={s.heading}>{children}</Tag>;
}

export function Lede({ children }: { children: React.ReactNode }) {
  return <p className={s.lede}>{children}</p>;
}
