import { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';

/**
 * Window control trio — minimize / maximize-restore / close.
 *
 * Lives in the right end of the custom title bar (the BrowserWindow is
 * `frame: false, titleBarStyle: 'hidden'` so we draw our own controls).
 * Each button is `-webkit-app-region: no-drag` so click events register
 * — the surrounding header has `app-region: drag` for window movement.
 *
 * Maximize/restore icon swaps based on the current window state. We
 * poll on click + listen to window resize because Electron doesn't
 * surface a native "maximized changed" event from the renderer side.
 */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let alive = true;
    void window.api.window.isMaximized().then((m) => {
      if (alive) setMaximized(m);
    });
    const onResize = (): void => {
      void window.api.window.isMaximized().then((m) => {
        if (alive) setMaximized(m);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      alive = false;
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const onMinimize = (): void => {
    void window.api.window.minimize();
  };
  const onMaximize = async (): Promise<void> => {
    const next = await window.api.window.maximizeToggle();
    setMaximized(next);
  };
  const onClose = (): void => {
    void window.api.window.close();
  };

  return (
    <div className="vlm-window-controls flex items-stretch">
      {/* Minus and X are thin glyphs — at the same nominal size they
          read smaller than Square's outline. Bump them up so the trio
          balances visually instead of arithmetically. */}
      <ControlButton onClick={onMinimize} title="Minimize" aria-label="Minimize">
        <Minus className="h-[18px] w-[18px]" strokeWidth={1.75} />
      </ControlButton>
      <ControlButton
        onClick={onMaximize}
        title={maximized ? 'Restore' : 'Maximize'}
        aria-label={maximized ? 'Restore' : 'Maximize'}
      >
        {maximized ? (
          <Copy className="h-[15px] w-[15px] rotate-90" strokeWidth={1.75} />
        ) : (
          <Square className="h-[15px] w-[15px]" strokeWidth={1.75} />
        )}
      </ControlButton>
      <ControlButton onClick={onClose} title="Close" aria-label="Close" variant="danger">
        <X className="h-[18px] w-[18px]" strokeWidth={1.75} />
      </ControlButton>
    </div>
  );
}

function ControlButton({
  onClick,
  title,
  children,
  variant = 'default',
  ...rest
}: {
  onClick: () => void;
  title: string;
  children: React.ReactNode;
  variant?: 'default' | 'danger';
  'aria-label': string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`vlm-window-ctrl-btn ${variant === 'danger' ? 'is-danger' : ''}`}
      {...rest}
    >
      {children}
    </button>
  );
}
