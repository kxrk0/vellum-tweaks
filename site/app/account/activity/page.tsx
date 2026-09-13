import type { Metadata } from 'next';

import { Panel, PageTitle } from '../../../components/account/Panel';
import { EventLine } from '../../../components/account/EventLine';
import { auth } from '../../../lib/auth';
import { listEvents } from '../../../lib/events';
import s from '../../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Activity — Vellum Code' };
export const dynamic = 'force-dynamic';

/** The whole history, in practice: a handful of rows a month per account. */
const LIMIT = 100;

export default async function ActivityPage() {
  const session = await auth();
  const events = await listEvents(session!.user!.id!, LIMIT);

  return (
    <>
      <PageTitle
        title="Activity"
        note="What has happened to this account. No IP addresses, no browsers, nothing about where you were — this answers what happened to your account, not where you have been."
      />

      <Panel
        title="History"
        note="Newest first."
        aside={<span className={s.chip}>{events.length}</span>}
      >
        {events.length === 0 ? (
          <p className={s.empty}>Nothing yet — sign in from the app and it shows up here.</p>
        ) : (
          <>
            <ul className={s.events}>
              {events.map((event) => (
                <EventLine key={event.id} event={event} />
              ))}
            </ul>
            {events.length === LIMIT && (
              <p className={s.fine}>The most recent {LIMIT} events. Older ones are still stored.</p>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
