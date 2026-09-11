import {
  PanelsTopLeft,
  GitCompareArrows,
  Layers,
  Repeat,
  ShieldCheck,
  MonitorPlay,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import s from '../../styles/components/features.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { FEATURES, type TileId } from '../../content/sections';

/**
 * One icon per capability, keyed on the tile's id rather than its title — the
 * titles get translated and the icons do not.
 */
const TILE_ICON: Record<TileId, LucideIcon> = {
  'agents-window': PanelsTopLeft,
  changes: GitCompareArrows,
  sessions: Layers,
  loop: Repeat,
  apply: ShieldCheck,
  preview: MonitorPlay,
  undo: Undo2,
};

/**
 * A specification sheet, not a deck of cards.
 *
 * Cards were the wrong shape here: seven rounded boxes floating on a surface is
 * what every product page does, and it says nothing about this one. A ruled
 * grid — numbered, iconed, hairlines only, no fill until you point at it — is
 * the register the app itself is written in.
 */
export function Features() {
  return (
    <Section id="features" flush>
      <div className={s.head}>
        <Eyebrow>{FEATURES.eyebrow}</Eyebrow>
        <Heading>{FEATURES.title}</Heading>
        <Lede>{FEATURES.lede}</Lede>
      </div>

      <div className={s.grid}>
        {FEATURES.tiles.map((tile, i) => {
          const Icon = TILE_ICON[tile.id];
          return (
            <article key={tile.id} className={cx(s.cell, tile.wide && s.wide)}>
              <div className={s.top}>
                <span className={s.mark}>
                  <Icon size={17} strokeWidth={1.5} aria-hidden />
                </span>
                <span className={s.index}>{String(i + 1).padStart(2, '0')}</span>
              </div>

              <h3 className={s.title}>{tile.title}</h3>
              <p className={s.body}>{tile.body}</p>

              {tile.pills && tile.pills.length > 0 && (
                <div className={s.tags}>
                  {tile.pills.map((p) => (
                    <span key={p} className={s.tag}>
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </Section>
  );
}
