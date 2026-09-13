import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Panel, Row, PageTitle } from '../../../components/account/Panel';
import { Button } from '../../../components/ui/Button';
import { DeleteAccount } from '../../../components/account/DeleteAccount';
import { auth, signOut } from '../../../lib/auth';
import { db } from '../../../lib/db';
import s from '../../../styles/components/dashboard.module.scss';

export const metadata: Metadata = { title: 'Account settings — Vellum Code' };
export const dynamic = 'force-dynamic';

async function signOutEverywhere(): Promise<void> {
  'use server';
  await signOut({ redirectTo: '/' });
}

/**
 * Deleting the account.
 *
 * One statement: `users` is the parent of every other table through
 * ON DELETE CASCADE, so the sessions, the devices, the pending codes and the
 * subscription go with it. There is no soft delete — nothing here is worth
 * keeping a tombstone for, and a person who asks to be forgotten should be.
 */
async function deleteAccount(): Promise<void> {
  'use server';
  const me = await auth();
  if (!me?.user?.id) return;
  await db().query('DELETE FROM users WHERE id = $1', [me.user.id]);
  await signOut({ redirect: false });
  redirect('/');
}

export default async function AccountSettingsPage() {
  const session = await auth();
  const user = session!.user!;

  return (
    <>
      <PageTitle
        title="Settings"
        note="Your profile comes from Google and is only what it returns: a name, an email address and an avatar."
      />

      <Panel title="Profile" note="Change these with your Google account; this page reflects them.">
        <Row label="Name">
          <span className={s.value}>{user.name ?? '—'}</span>
        </Row>
        <Row label="Email">
          <span className={s.valueMono}>{user.email}</span>
        </Row>
      </Panel>

      <Panel
        title="This browser"
        note="Signing out here does not touch the app on your computers — each holds its own license until it expires."
      >
        <Row label="Sign out">
          <form action={signOutEverywhere}>
            <Button type="submit" weight="quiet" size="sm">
              Sign out
            </Button>
          </form>
        </Row>
      </Panel>

      <Panel
        title="Delete account"
        note="Removes your profile, your connected devices and your plan. It cannot be undone, and nothing on your own machines is touched."
      >
        <Row label="Delete everything" note={`Signed in as ${user.email}`}>
          <DeleteAccount action={deleteAccount} />
        </Row>
      </Panel>
    </>
  );
}
