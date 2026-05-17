import { useEffect, useState } from 'react';

function MinimizeIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
      <path d="M0 5h10" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

function MaxIcon({ maximized }: { maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
        <rect x="0.5" y="2.5" width="6" height="6" stroke="currentColor" strokeWidth="1" />
        <path d="M2.5 0.5h6v6" stroke="currentColor" strokeWidth="1" />
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
      <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
      <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

function VellumMark() {
  return (
    <div
      className="relative h-5 w-5 shrink-0 rounded-md"
      style={{
        background: 'linear-gradient(155deg, #1c1c1c 0%, #0d0d0d 100%)',
        boxShadow: [
          '0 2px 8px -3px rgba(0,0,0,0.55)',
          'inset 0 0 0 1px rgba(255,255,255,0.06)',
          'inset 0 1px 0 0 rgba(255,255,255,0.08)'
        ].join(', ')
      }}
    >
      <svg
        viewBox="0 0 32 32"
        className="absolute inset-0 m-auto h-3 w-3"
        fill="none"
        aria-hidden
      >
        <defs>
          <linearGradient id="titlebar-v-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#c4c4c4" />
          </linearGradient>
        </defs>
        <path
          d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z"
          fill="url(#titlebar-v-fill)"
        />
      </svg>
    </div>
  );
}

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    window.api.window.isMaximized().then((m) => {
      if (active) setMaximized(m);
    });
    return () => {
      active = false;
    };
  }, []);

  const onMin = () => window.api.window.minimize();
  const onMax = async () => {
    const m = await window.api.window.maximizeToggle();
    setMaximized(m);
  };
  const onClose = () => window.api.window.close();

  return (
    <div className="relative shrink-0">
      {/* 1px gradient strip — the only "neon" accent of the chrome */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.5) 35%, rgba(255, 255, 255, 0.5) 65%, transparent 100%)'
        }}
      />
      <div
        className="app-drag flex items-center justify-between border-b border-border-subtle bg-bg-chrome pl-4"
        style={{ height: 38 }}
      >
        <div className="flex items-center gap-2.5">
          <VellumMark />
          <span className="font-display text-[13px] font-semibold tracking-tight text-text-primary">
            Vellum
          </span>
          <span className="font-display text-[13px] font-medium tracking-tight text-text-tertiary">
            Tweaks
          </span>
        </div>
        <div className="app-no-drag flex h-full">
          <button
            aria-label="Minimize"
            onClick={onMin}
            className="flex h-full w-12 items-center justify-center text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
          >
            <MinimizeIcon />
          </button>
          <button
            aria-label="Maximize"
            onClick={onMax}
            className="flex h-full w-12 items-center justify-center text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
          >
            <MaxIcon maximized={maximized} />
          </button>
          <button
            aria-label="Close"
            onClick={onClose}
            className="flex h-full w-12 items-center justify-center text-text-secondary hover:bg-danger hover:text-white"
          >
            <CloseIcon />
          </button>
        </div>
      </div>
    </div>
  );
}
