import { Leaf } from '../leaf/Leaf';
import { ButtonLink } from '../ui/Button';
import { PLANS } from '../../content/plans';
import { cx } from '../../lib/cx';
import s from '../../styles/components/pricing.module.scss';

/**
 * Three plans on one sheet, and the first one is the product.
 *
 * One ruled surface split into columns rather than three floating cards: the
 * plans are one decision read across, not three products. The free column is
 * the lit one because it is the one you can have today — neither paid plan is
 * on sale, and each says so instead of offering a dead button.
 */
export function Pricing() {
  return (
    <Leaf
      id="pricing"
      folio="v"
      title="Your keys, every plan."
      lede="Every plan reaches every model on your own key. A paid plan buys what runs on our side: your setup across machines, and a team's controls."
      gloss="The free column is the whole application. Nothing here is a trial."
    >
      <div className={s.sheet}>
        {PLANS.map((plan) => (
          <article key={plan.tier} className={cx(s.column, plan.available && s.current)}>
            <header className={s.columnHead}>
              <h3 className={s.name}>{plan.name}</h3>
              <span className={s.price}>{plan.price}</span>
            </header>
            <p className={s.note}>{plan.note}</p>
            <ul className={s.list}>
              {plan.includes.map((line) => (
                <li key={line} className={s.item}>
                  {line}
                </li>
              ))}
            </ul>
            <div className={s.foot}>
              {plan.available ? (
                <ButtonLink href="/#download" size="sm">
                  Download
                </ButtonLink>
              ) : (
                <span className={s.pending}>Not on sale yet</span>
              )}
            </div>
          </article>
        ))}
      </div>
    </Leaf>
  );
}
