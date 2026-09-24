import s from '../../styles/components/primitives.module.scss';
import { Heading, Lede } from './primitives';

/**
 * A section's heading, its one line, and anything that belongs beside it.
 *
 * No label above the heading: the old tracked-out eyebrow said the section's
 * name and nothing else.
 */
export function SectionHead({
  title,
  lede,
  large = false,
  children,
}: {
  title: React.ReactNode;
  lede?: React.ReactNode;
  /** The page's closing instruction is set larger than any other heading. */
  large?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <header className={large ? `${s.head} ${s.large}` : s.head}>
      <div className={s.headRow}>
        <Heading>{title}</Heading>
        {children}
      </div>
      {lede && <Lede>{lede}</Lede>}
    </header>
  );
}
