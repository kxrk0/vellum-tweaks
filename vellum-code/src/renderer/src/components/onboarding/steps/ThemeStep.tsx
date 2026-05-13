import { useState } from 'react';
import { cn } from '@/lib/cn';

type ThemeId = 'charcoal' | 'high-contrast' | 'soft-light';

interface ThemeTile {
  id: ThemeId;
  label: string;
  active: boolean;
  bg: string;
  surface: string;
  text: string;
  accent: string;
}

const THEMES: ThemeTile[] = [
  {
    id: 'charcoal',
    label: 'Charcoal',
    active: true,
    bg: '#0e0e0e',
    surface: '#1d1d1d',
    text: '#ffffff',
    accent: '#ffffff'
  },
  {
    id: 'high-contrast',
    label: 'High Contrast',
    active: false,
    bg: '#000000',
    surface: '#0a0a0a',
    text: '#ffffff',
    accent: '#ffff00'
  },
  {
    id: 'soft-light',
    label: 'Soft Light',
    active: false,
    bg: '#f5f4f0',
    surface: '#ffffff',
    text: '#1a1a1a',
    accent: '#1a1a1a'
  }
];

interface Props {
  onNext: (themeId: ThemeId) => void;
  onBack: () => void;
}

export function ThemeStep({ onNext, onBack }: Props) {
  const [selected, setSelected] = useState<ThemeId>('charcoal');

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">Pick a theme</h2>
        <p className="vlm-onboarding-step-subtitle">
          You can change this any time in Settings.
        </p>
      </div>

      <div className="flex gap-4 mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => t.active && setSelected(t.id)}
            title={t.active ? t.label : `${t.label} — coming soon`}
            className={cn(
              'vlm-onboarding-card flex-1 flex flex-col gap-3 text-left relative',
              selected === t.id && t.active && 'is-active',
              !t.active && 'opacity-40 cursor-not-allowed'
            )}
          >
            {/* Mini chat bubble preview */}
            <div
              className="rounded-lg overflow-hidden"
              style={{
                background: t.bg,
                padding: '12px',
                border: `1px solid ${t.text === '#ffffff' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.1)'}`
              }}
            >
              {/* Simulated message bubbles */}
              <div className="flex flex-col gap-2">
                {/* User message */}
                <div className="flex justify-end">
                  <div
                    className="text-[9px] leading-snug px-2.5 py-1.5 rounded-lg max-w-[80%]"
                    style={{
                      background: t.accent,
                      color: t.bg,
                      fontFamily: '"Geist Variable", sans-serif'
                    }}
                  >
                    Refactor this function
                  </div>
                </div>
                {/* Assistant message */}
                <div className="flex justify-start">
                  <div
                    className="text-[9px] leading-snug px-2.5 py-1.5 rounded-lg max-w-[90%]"
                    style={{
                      background: t.surface,
                      color: t.text,
                      border: `1px solid ${t.text === '#ffffff' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`,
                      fontFamily: '"Geist Variable", sans-serif'
                    }}
                  >
                    Here is the refactored version…
                  </div>
                </div>
                {/* Streaming caret row */}
                <div className="flex justify-start">
                  <div
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg"
                    style={{
                      background: t.surface,
                      border: `1px solid ${t.text === '#ffffff' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`
                    }}
                  >
                    <span
                      className="inline-block w-0.5 h-2.5 rounded-full"
                      style={{ background: t.accent, opacity: 0.7 }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-text-primary">{t.label}</span>
              {!t.active && (
                <span className="text-[10px] text-text-muted uppercase tracking-wide">Soon</span>
              )}
              {t.active && selected === t.id && (
                <span
                  className="flex h-4 w-4 items-center justify-center rounded-full bg-text-primary"
                >
                  <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5">
                    <path d="M2 6l3 3 5-5" stroke="#0a0a0a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              )}
            </div>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between mt-auto pt-8 animate-rise" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          Back
        </button>
        <button
          type="button"
          onClick={() => onNext(selected)}
          className="vlm-cta h-[36px] px-5 text-[13px]"
        >
          Continue
        </button>
      </div>
    </div>
  );
}
