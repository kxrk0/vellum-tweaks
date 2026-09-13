import type { Metadata } from 'next';

import { PageTitle } from '../../../components/account/Panel';
import { auth } from '../../../lib/auth';
import { tierFor } from '../../../lib/license';
import { PLANS } from '../../../content/plans';
import s from '../../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Plan — Vellum Code' };
export const dynamic = 'force-dynamic';

/**
 * The plan, and the one above it.
 *
 * Two cards on a row — what you are on, and what you could move to — then the
 * full comparison. The arrangement is the one every developer tool uses for
 * this page; the contents are ours, which means no usage meter and no
 * on-demand billing, because this server cannot see either. It reads from
 * content/plans.ts, the same source as the pricing section, so the two cannot
 * drift apart.
 */
export default async function PlanPage() {
  const session = await auth();
  const tier = await tierFor(session!.user!.id!);

  const current = PLANS.find((p) => p.tier === tier) ?? PLANS[0]!;
  // The next tier up, if there is one. On Max there is nothing to offer and the
  // card is simply absent rather than present and disabled.
  const nextUp = PLANS[PLANS.findIndex((p) => p.tier === current.tier) + 1] ?? null;

  return (
    <>
      <PageTitle
        title="Plan"
        note="Every plan reaches every model — the keys are yours. What a paid plan buys is the part that runs on our side."
      />

      <div className={s.cardPair}>
        <section className={s.planCard}>
          <span className={s.planEyebrow}>Current plan</span>
          <h2 className={s.planName}>
            {current.name}
            <span className={s.planPrice}>{current.price}</span>
          </h2>
          <p className={s.planNote}>{current.note}</p>
          <p className={s.fine}>
            {current.tier === 'free'
              ? 'No renewal date — it does not expire, and there is nothing to cancel.'
              : 'Renews monthly. Cancelling keeps the plan until the period ends.'}
          </p>
        </section>

        {nextUp && (
          <section className={s.planCard} data-upgrade>
            <span className={s.planEyebrow}>Upgrade available</span>
            <h2 className={s.planName}>
              {nextUp.name}
              <span className={s.planPrice}>{nextUp.price}</span>
            </h2>
            <p className={s.planNote}>{nextUp.note}</p>
            <ul className={s.includes}>
              {nextUp.includes
                .filter((line) => !line.startsWith('Everything in'))
                .map((line) => (
                  <li key={line} className={s.include}>
                    {line}
                  </li>
                ))}
            </ul>
            <p className={s.fine}>
              Not on sale yet. When it is, this is where it happens — and nothing you can do today
              will be taken away and sold back to you.
            </p>
          </section>
        )}
      </div>

      <div className={s.compare}>
        {PLANS.map((plan) => (
          <article
            key={plan.tier}
            className={s.compareCard}
            data-current={plan.tier === current.tier || undefined}
          >
            <header className={s.compareHead}>
              <h3 className={s.compareName}>{plan.name}</h3>
              <span className={s.comparePrice}>{plan.price}</span>
            </header>
            <p className={s.compareNote}>{plan.note}</p>
            <ul className={s.includes}>
              {plan.includes.map((line) => (
                <li key={line} className={s.include}>
                  {line}
                </li>
              ))}
            </ul>
            {plan.tier === current.tier && <span className={s.compareMark}>Your plan</span>}
          </article>
        ))}
      </div>
    </>
  );
}
