import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { ButtonLink } from '../ui/Button';
import { PLANS } from '../../content/plans';
import s from '../../styles/components/pricing.module.scss';

/**
 * Three plans, and the first one is the product.
 *
 * The section leads with what a pricing table usually buries: every tier
 * reaches every model, because the keys are the user's. What the paid tiers
 * sell is state held between machines and the controls a team needs — the
 * things that cost something to run. A tier that rationed model access would
 * be charging for what the user already pays their provider for.
 *
 * Neither paid plan is on sale, and neither card pretends otherwise: they
 * carry a "Soon" price and no button. A dead Buy button is worse than an
 * honest gap.
 */
export function Pricing() {
  return (
    <Section id="pricing">
      <div className={s.head}>
        <Eyebrow>Plans</Eyebrow>
        <Heading>Your keys, every plan.</Heading>
        <Lede>
          No tier limits which models you reach or how much you use them — you bring your own
          provider key and that is between you and them. What a paid plan buys is the part that
          runs on our side: your setup following you between machines, and the controls a team has
          to have.
        </Lede>
      </div>

      <div className={s.grid}>
        {PLANS.map((plan) => (
          <article key={plan.tier} className={s.card} data-current={plan.available || undefined}>
            <header className={s.cardHead}>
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
    </Section>
  );
}
