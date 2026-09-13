'use client';

import { useEffect, useRef, useState } from 'react';
import { LogIn, LayoutDashboard, LogOut, ChevronDown } from 'lucide-react';

import s from '../../styles/components/account-menu.module.scss';
import { cx } from '../../lib/cx';

/**
 * Who you are, in the nav bar.
 *
 * Read on the CLIENT rather than on the server, deliberately. Every marketing
 * page here is static and cached for an hour; calling `auth()` to render the
 * bar would make each of them dynamic — a database round trip per visit for a
 * page whose content does not depend on the visitor. The session endpoint is
 * one small fetch, and until it answers the bar shows nothing rather than
 * guessing wrong and flipping.
 */

interface SessionUser {
  name?: string | null;
  email?: string | null;
  image?: string | null;
}

export function AccountMenu() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/auth/session')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { user?: SessionUser } | null) => {
        if (alive) setUser(data?.user ?? null);
      })
      .catch(() => {
        // No accounts on this server, or offline. Neither is worth an error in
        // a navigation bar: the menu simply does not appear.
        if (alive) setUser(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Still asking. A placeholder of the right size keeps the bar from jumping
  // when the answer lands.
  if (user === undefined) return <span className={s.placeholder} aria-hidden />;

  if (user === null) {
    return (
      <a href="/signin" className={s.signIn}>
        <LogIn size={14} strokeWidth={1.75} aria-hidden />
        Sign in
      </a>
    );
  }

  const initial = (user.name ?? user.email ?? '?').trim().charAt(0).toUpperCase();

  return (
    <div ref={wrapRef} className={s.wrap}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx(s.trigger, open && s.triggerOpen)}
      >
        {user.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.image} alt="" className={s.avatar} width={26} height={26} />
        ) : (
          <span className={s.fallback}>{initial}</span>
        )}
        <ChevronDown size={13} strokeWidth={2} className={s.caret} aria-hidden />
      </button>

      {open && (
        <div className={s.menu} role="menu">
          <div className={s.identity}>
            <span className={s.name}>{user.name ?? 'Signed in'}</span>
            <span className={s.email}>{user.email}</span>
          </div>
          <a href="/account" className={s.item} role="menuitem">
            <LayoutDashboard size={14} strokeWidth={1.75} aria-hidden />
            Dashboard
          </a>
          <a href="/api/auth/signout" className={s.item} role="menuitem">
            <LogOut size={14} strokeWidth={1.75} aria-hidden />
            Sign out
          </a>
        </div>
      )}
    </div>
  );
}
