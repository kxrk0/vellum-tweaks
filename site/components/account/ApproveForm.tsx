import { redirect } from 'next/navigation';

import { Button } from '../ui/Button';
import { auth } from '../../lib/auth';
import { db } from '../../lib/db';
import s from '../../styles/components/account.module.scss';

/**
 * Approving one waiting device.
 *
 * The approval is a POST through a server action — never a GET on a link —
 * because a link that grants a session to whoever loads it is a link an email
 * can fire on the reader's behalf.
 */
export function ApproveForm({
  code,
  pending,
}: {
  code: string;
  pending: { label: string; platform: string | null; appVersion: string | null } | null;
}) {
  async function approve(form: FormData): Promise<void> {
    'use server';
    const session = await auth();
    if (!session?.user?.id) return;
    const entered = String(form.get('code') ?? '').trim().toUpperCase();
    if (!entered) return;

    // The WHERE clause is the whole authorisation check: an expired code, an
    // already-claimed one, or one someone else has approved matches nothing.
    const res = await db().query(
      `UPDATE device_codes
          SET user_id = $1, approved_at = now()
        WHERE user_code = $2
          AND approved_at IS NULL
          AND claimed_at IS NULL
          AND expires_at > now()`,
      [session.user.id, entered]
    );
    // Nothing matched: fall back to re-rendering this page, which looks the
    // code up again and says why it is not waiting.
    if (res.rowCount === 0) redirect(`/activate?code=${encodeURIComponent(entered)}`);
    // Approved. The next page hands the person back to the app rather than
    // leaving them on a form that has done its job.
    redirect('/activate/done');
  }

  return (
    <form action={approve} className={s.form}>
      {pending && (
        <div className={s.pending}>
          <span className={s.pendingLabel}>{pending.label}</span>
          <span className={s.pendingMeta}>
            {[pending.platform, pending.appVersion && `v${pending.appVersion}`]
              .filter(Boolean)
              .join(' · ') || 'waiting'}
          </span>
        </div>
      )}
      <label className={s.field}>
        <span className={s.fieldLabel}>Code from the app</span>
        <input
          name="code"
          defaultValue={code}
          placeholder="ABCD-EFGH"
          autoComplete="off"
          spellCheck={false}
          className={s.input}
          required
        />
      </label>
      <Button type="submit" size="md">
        Connect this device
      </Button>
    </form>
  );
}
