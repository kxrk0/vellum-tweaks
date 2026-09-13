import type { Metadata } from 'next';

import { Panel, Row, PageTitle } from '../../components/account/Panel';
import { EventLine } from '../../components/account/EventLine';
import { ButtonLink } from '../../components/ui/Button';
import { CopyCommand } from '../../components/ui/CopyCommand';
import { auth } from '../../lib/auth';
import { db } from '../../lib/db';
import { listEvents } from '../../lib/events';
import { tierFor } from '../../lib/license';
import { getRelease } from '../../lib/release';
import { PLANS } from '../../content/plans';
import s from '../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Account — Vellum Code' };
export const dynamic = 'force-dynamic';

/** How many events the overview shows before sending you to the full list. */
const RECENT = 5;

function megabytes(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(0)} MB`;
}

/**
 * Compare two dotted versions. Returns true when `a` is behind `b`.
 *
 * Numeric per segment, so 0.3.10 is ahead of 0.3.9 — a string compare would
 * say the opposite, and the first time it mattered would be the release after
 * 0.3.9.
 */
function isBehind(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

export default async function OverviewPage() {
  const session = await auth();
  const userId = session!.user!.id!;

  const [tier, release, events] = await Promise.all([
    tierFor(userId),
    getRelease(),
    listEvents(userId, RECENT),
  ]);

  const { rows: devices } = await db().query<{ app_version: string | null }>(
    'SELECT app_version FROM devices WHERE user_id = $1 AND revoked_at IS NULL',
    [userId]
  );
  const behind = devices.filter(
    (d) => d.app_version && isBehind(d.app_version, release.version)
  ).length;
  const plan = PLANS.find((p) => p.tier === tier) ?? PLANS[0]!;

  return (
    <>
      <PageTitle
        title="Overview"
        note="Your plan, the machines it reaches, and what has happened to the account. Everything the agent does happens on those machines, with your own provider keys."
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
        title="Install"
        note={
          release.live
            ? 'What the update feed is serving right now. The app updates itself; this is here for a new machine.'
            : 'The update feed could not be read, so this is the version this site was built from.'
        }
        aside={<span className={s.chip}>v{release.version}</span>}
      >
        <Row
          label="Desktop app"
          note={[
            release.sizeBytes ? megabytes(release.sizeBytes) : null,
            'Windows installer',
            devices.length === 0
              ? null
              : behind === 0
                ? 'every device is current'
                : `${behind} of ${devices.length} behind`,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <ButtonLink href={release.downloadUrl ?? '/#download'} size="sm" external={Boolean(release.downloadUrl)}>
            Download
          </ButtonLink>
        </Row>
        <Row label="Command line" note="The same engine without the window.">
          <CopyCommand command="npm i -g vellum-code" />
        </Row>
      </Panel>

      <Panel
        title="Recent activity"
        note="Sign-ins, and devices coming and going."
        aside={
          events.length > 0 ? (
            <a href="/account/activity" className={s.panelLink}>
              See all
            </a>
          ) : undefined
        }
      >
        {events.length === 0 ? (
          <p className={s.empty}>Nothing yet — sign in from the app and it shows up here.</p>
        ) : (
          <ul className={s.events}>
            {events.map((event) => (
              <EventLine key={event.id} event={event} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
