import type { Metadata } from 'next';

import { Panel, Row, PageTitle } from '../../components/account/Panel';
import { ButtonLink } from '../../components/ui/Button';
import { auth } from '../../lib/auth';
import { db } from '../../lib/db';
import { tierFor } from '../../lib/license';
import { PLANS } from '../../content/plans';
import s from '../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Account — Vellum Code' };
export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const tier = await tierFor(userId);
  const { rows } = await db().query<{ count: string }>(
    'SELECT count(*) FROM devices WHERE user_id = $1 AND revoked_at IS NULL',
    [userId]
  );
  const deviceCount = Number(rows[0]?.count ?? 0);
  const plan = PLANS.find((p) => p.tier === tier) ?? PLANS[0]!;

  return (
    <>
      <PageTitle
        title="Overview"
        note="Your plan, and the machines it reaches. Everything the agent does happens on those machines, with your own provider keys."
      />

      <Panel title="Plan" note={plan.note} aside={<span className={s.chip}>{plan.name}</span>}>
        <ul className={s.includes}>
          {plan.includes.map((line) => (
            <li key={line} className={s.include}>
              {line}
            </li>
          ))}
        </ul>
        {tier === 'free' && (
          <p className={s.fine}>
            Paid plans are not on sale yet. Nothing the app does today sits behind one: no tier
            limits which models you reach, or how much you use them.
          </p>
        )}
      </Panel>

      <Panel
        title="Devices"
        note="Copies of the app signed in as you."
        aside={<span className={s.chip}>{deviceCount}</span>}
      >
        {deviceCount === 0 ? (
          <Row
            label="No device connected"
            note="Install the app, then open Settings → Account and choose Sign in."
          >
            <ButtonLink href="/#download" size="sm" weight="quiet">
              Download
            </ButtonLink>
          </Row>
        ) : (
          <Row
            label={`${deviceCount} connected`}
            note="Review them, or revoke one you no longer have."
          >
            <ButtonLink href="/account/devices" size="sm" weight="quiet">
              Manage
            </ButtonLink>
          </Row>
        )}
      </Panel>
    </>
  );
}
