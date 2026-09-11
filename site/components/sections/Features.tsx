import s from '../../styles/components/features.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { FEATURES } from '../../content/sections';

export function Features() {
  return (
    <Section id="features" flush>
      <div className={s.head}>
        <Eyebrow>{FEATURES.eyebrow}</Eyebrow>
        <Heading>{FEATURES.title}</Heading>
        <Lede>{FEATURES.lede}</Lede>
      </div>

      <div className={s.grid}>
        {FEATURES.tiles.map((tile) => (
          <article key={tile.title} className={cx(s.tile, tile.wide && s.wide)}>
            <h3 className={s.title}>{tile.title}</h3>
            <p className={s.body}>{tile.body}</p>
            {tile.pills && tile.pills.length > 0 && (
              <div className={s.pills}>
                {tile.pills.map((p) => (
                  <span key={p} className={s.pill}>
                    {p}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </Section>
  );
}
