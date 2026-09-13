'use client';

import { useEffect, useState } from 'react';

import { Button } from '../ui/Button';
import s from '../../styles/components/account.module.scss';

/**
 * Hand the person back to the app they came from.
 *
 * `vellum://` is registered by the desktop app, and the main process restores
 * and focuses its window for any link it receives — so the URL does not have
 * to mean anything, it only has to arrive. A browser that has no handler
 * registered does nothing at all, which is why the button stays on screen
 * rather than the page relying on the jump.
 *
 * Fired from an effect after a beat, not on render: a navigation the moment
 * the page paints reads as a crash, and some browsers refuse a protocol jump
 * that was not preceded by a user gesture — the button is the gesture.
 */
const RETURN_URL = 'vellum://account/connected';
const DELAY_MS = 600;

export function ReturnToApp() {
  const [tried, setTried] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      window.location.href = RETURN_URL;
      setTried(true);
    }, DELAY_MS);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <>
      <Button size="md" onClick={() => { window.location.href = RETURN_URL; }}>
        Open Vellum Code
      </Button>
      {tried && (
        <p className={s.fine}>
          If nothing happened, the app is already waiting — switch to it and it will be signed in.
        </p>
      )}
    </>
  );
}
