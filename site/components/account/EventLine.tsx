import type { AccountEvent } from '../../lib/events';
import s from '../../styles/components/dashboard.module.scss';

/**
 * One line of account history.
 *
 * The sentence is built here rather than stored, so the wording can be fixed
 * without rewriting rows — the database keeps the fact (kind + detail) and
 * this decides how to say it.
 */
function describe(event: AccountEvent): string {
  const detail = event.detail ?? {};
  const label = typeof detail.label === 'string' ? detail.label : 'a device';
  const version = typeof detail.version === 'string' ? detail.version : null;
  const tier = typeof detail.tier === 'string' ? detail.tier : null;

  switch (event.kind) {
    case 'device_connected':
      return `${label} was connected${version ? ` on v${version}` : ''}`;
    case 'device_revoked':
      return `${label} was revoked`;
    case 'device_renewed':
      return `${label} renewed${version ? ` on v${version}` : ''}`;
    case 'plan_changed':
      return `Plan changed${tier ? ` to ${tier}` : ''}`;
    case 'signed_in':
      return 'Signed in at vellumcode.com';
  }
}

/** Absolute for anything older than a day; relative while it is still "today". */
function when(at: Date): string {
  const mins = Math.round((Date.now() - at.getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function EventLine({ event }: { event: AccountEvent }) {
  return (
    <li className={s.event}>
      <span className={s.eventText}>{describe(event)}</span>
      <time className={s.eventWhen} dateTime={new Date(event.created_at).toISOString()}>
        {when(new Date(event.created_at))}
      </time>
    </li>
  );
}
