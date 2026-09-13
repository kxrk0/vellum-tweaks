'use client';

import { usePathname } from 'next/navigation';
import { Gauge, History, MonitorSmartphone, SlidersHorizontal, Sparkles } from 'lucide-react';

import s from '../../styles/components/dashboard.module.scss';
import { cx } from '../../lib/cx';

/**
 * The dashboard's rail: who you are, then where you can go.
 *
 * A jump list rather than a set of pills — the same register the app's own
 * settings rail settled on, so someone who uses both does not have to learn
 * this one separately. The marker against the current panel is a rule, not a
 * fill.
 */
const PANELS = [
  { href: '/account', label: 'Overview', icon: Gauge },
  { href: '/account/plan', label: 'Plan', icon: Sparkles },
  { href: '/account/devices', label: 'Devices', icon: MonitorSmartphone },
  { href: '/account/activity', label: 'Activity', icon: History },
  { href: '/account/settings', label: 'Settings', icon: SlidersHorizontal },
] as const;

export function AccountRail({
  name,
  email,
  image,
}: {
  name: string | null;
  email: string | null;
  image: string | null;
}) {
  const pathname = usePathname();
  const initial = (name ?? email ?? '?').trim().charAt(0).toUpperCase();

  return (
    <aside className={s.rail}>
      <div className={s.identity}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className={s.avatar} width={40} height={40} />
        ) : (
          <span className={s.avatarFallback}>{initial}</span>
        )}
        <span className={s.identityText}>
          <span className={s.identityName}>{name ?? 'Your account'}</span>
          <span className={s.identityEmail}>{email}</span>
        </span>
      </div>

      <nav className={s.nav} aria-label="Account">
        {PANELS.map((panel) => {
          const active = pathname === panel.href;
          const Icon = panel.icon;
          return (
            <a
              key={panel.href}
              href={panel.href}
              aria-current={active ? 'page' : undefined}
              className={cx(s.navItem, active && s.navItemOn)}
            >
              <Icon size={15} strokeWidth={1.6} aria-hidden />
              {panel.label}
            </a>
          );
        })}
      </nav>
    </aside>
  );
}
