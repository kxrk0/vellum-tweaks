'use client';

import { useState } from 'react';

import { Button } from '../ui/Button';
import s from '../../styles/components/dashboard.module.scss';

/**
 * Two clicks to delete, and the second one says what it does.
 *
 * A confirm() dialog would do the same job in one line, but it renders in the
 * browser's chrome with the browser's words — and this is the one control on
 * the site that cannot be undone, so it should look like it belongs to the
 * page that is about to act.
 */
export function DeleteAccount({ action }: { action: () => Promise<void> }) {
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <Button weight="quiet" size="sm" onClick={() => setArmed(true)}>
        Delete account
      </Button>
    );
  }

  return (
    <span className={s.confirm}>
      <span className={s.confirmText}>This cannot be undone.</span>
      <form action={action}>
        <Button type="submit" size="sm">
          Delete it
        </Button>
      </form>
      <Button weight="quiet" size="sm" onClick={() => setArmed(false)}>
        Cancel
      </Button>
    </span>
  );
}
