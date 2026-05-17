import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAccount } from '@renderer/stores/account';

/**
 * Subscribes to account state from the main process and keeps the renderer
 * Zustand store in sync. Mount once near the app root.
 *
 * On a null → not-null transition (a fresh login), navigates the renderer to
 * the dashboard so users don't land back on whatever route they were on
 * (e.g. /settings, where they kicked off the login).
 */
export function AccountListener(): null {
  const setAccount = useAccount((s) => s.setAccount);
  const setHydrated = useAccount((s) => s.setHydrated);
  const applyLoginEvent = useAccount((s) => s.applyLoginEvent);
  const navigate = useNavigate();

  const wasSignedIn = useRef<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.api.account.getStatus().then((acc) => {
      if (cancelled) return;
      setAccount(acc);
      setHydrated();
      wasSignedIn.current = !!acc;
    });

    const offStatus = window.api.account.onStatusChange((acc) => {
      const previously = wasSignedIn.current;
      setAccount(acc);
      // null → not-null transition = a fresh login. Drop the user on the
      // dashboard rather than wherever they kicked the flow off from.
      if (previously === false && acc) {
        navigate('/');
      }
      wasSignedIn.current = !!acc;
    });
    const offLogin = window.api.account.onLoginEvent((e) => {
      applyLoginEvent(e);
    });

    return () => {
      cancelled = true;
      offStatus();
      offLogin();
    };
  }, [setAccount, setHydrated, applyLoginEvent, navigate]);

  return null;
}
