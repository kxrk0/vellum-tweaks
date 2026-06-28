import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from 'lucide-react';

/**
 * FeatureTour — short post-onboarding walkthrough that points at the IDE's
 * primary surfaces. Fires once after the user finishes the OnboardingWizard
 * (gated by localStorage so it doesn't reappear on every boot). Can also be
 * triggered manually from Settings → Help → "Show feature tour".
 *
 * Each step targets a DOM selector. The tour reads the target's bounding
 * rect on every frame, draws a soft cut-out over the rest of the screen,
 * and pins a tooltip card next to the target with a Next button.
 */

const STORAGE_KEY = 'vellum.tour.completed';

interface Step {
  /** CSS selector for the highlighted element. */
  target: string;
  /** Tooltip title — short and direct. */
  title: string;
  /** Tooltip body — one or two sentences. */
  body: string;
  /** Preferred placement around the target. */
  placement?: 'top' | 'bottom' | 'left' | 'right';
}

const STEPS: Step[] = [
  {
    // Match the real composer placeholder ("Ask Vellum anything…"). The old
    // "Ask anything" prefix never matched, so step 1 rendered the broken
    // "not visible" fallback on first launch.
    target: 'textarea[placeholder^="Ask Vellum"]',
    title: 'Chat with the agent',
    body: 'Type a prompt here. Use @ to mention files, / for slash commands.',
    placement: 'top'
  },
  {
    target: '[aria-haspopup="listbox"][aria-expanded]',
    title: 'Pick a mode',
    body: 'Switch between Chat / Agent / Plan / Persona modes per turn.',
    placement: 'top'
  },
  {
    target: '.vlm-sidebar-icon-row',
    title: 'Sidebar tabs',
    body: 'Files, Search, Agents, Pulse, Outline. Click the chevron to manage which tabs are pinned.',
    placement: 'right'
  },
  {
    target: '.vlm-sidebar-chevron',
    title: 'More tabs',
    body: 'Codebase Map, Pull Requests, Preview, Security Review and Pulse live here. Pin the ones you use.',
    placement: 'bottom'
  },
  {
    target: 'header',
    title: 'Command palette',
    body: 'Press Ctrl+Shift+P (Cmd+Shift+P on Mac) to fuzzy-find every IDE action.',
    placement: 'bottom'
  }
];

export function isTourCompleted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTourCompleted(): void {
  try {
    localStorage.setItem(STORAGE_KEY, '1');
  } catch { /* ignore */ }
}

export function resetTour(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}

interface Props {
  open: boolean;
  onClose: () => void;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function FeatureTour({ open, onClose }: Props) {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [missing, setMissing] = useState(false);
  // Only tour surfaces that actually exist in the current layout. The app is
  // Hub-only now — several legacy IDE selectors (sidebar icon row, chevron)
  // are never mounted, so without this filter the tour showed 3 broken steps
  // on first launch. Recomputed each time the tour opens.
  const [steps, setSteps] = useState<Step[]>(STEPS);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    const present = STEPS.filter((s) => document.querySelector(s.target));
    setSteps(present.length > 0 ? present : STEPS);
    setStepIdx(0);
  }, [open]);

  const step = steps[stepIdx];

  // Track the target's bounding rect — re-measure on every frame while
  // the step is active so the cut-out tracks layout shifts.
  useLayoutEffect(() => {
    if (!open || !step) {
      setRect(null);
      return;
    }
    const measure = (): void => {
      const el = document.querySelector<HTMLElement>(step.target);
      if (!el) {
        setMissing(true);
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      // Add a small padding to the highlight so the target breathes.
      setRect({
        top: r.top - 6,
        left: r.left - 6,
        width: r.width + 12,
        height: r.height + 12
      });
      setMissing(false);
    };
    measure();
    const tick = (): void => {
      measure();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [open, stepIdx, step]);

  // ESC closes; arrow keys navigate.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        markTourCompleted();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        nextStep();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function nextStep(): void {
    if (stepIdx >= steps.length - 1) {
      markTourCompleted();
      onClose();
    } else {
      setStepIdx((i) => i + 1);
    }
  }

  function skip(): void {
    markTourCompleted();
    onClose();
  }

  if (!open || !step) return null;

  // Compute tooltip position relative to the target rect.
  const tipPos = rect ? computeTipPos(rect, step.placement ?? 'bottom') : null;

  return createPortal(
    <div
      className="vlm-tour-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2000,
        pointerEvents: 'none'
      }}
    >
      {/* Dim backdrop with a cut-out over the target rect. We use SVG mask
          for a clean rectangular hole — works in both Electron Chromium
          versions we ship. */}
      <svg
        width="100%"
        height="100%"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}
        onClick={skip}
      >
        <defs>
          <mask id="tour-hole">
            <rect width="100%" height="100%" fill="white" />
            {rect && (
              <rect
                x={rect.left}
                y={rect.top}
                width={rect.width}
                height={rect.height}
                rx={10}
                ry={10}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(10,10,10,0.62)"
          mask="url(#tour-hole)"
        />
        {/* Soft border around the highlighted rect */}
        {rect && (
          <rect
            x={rect.left}
            y={rect.top}
            width={rect.width}
            height={rect.height}
            rx={10}
            ry={10}
            fill="none"
            stroke="rgba(255,255,255,0.35)"
            strokeWidth="1.5"
            style={{ pointerEvents: 'none' }}
          />
        )}
      </svg>

      {/* Tooltip card */}
      {tipPos && (
        <div
          className="vlm-tour-tip"
          style={{
            position: 'absolute',
            top: tipPos.top,
            left: tipPos.left,
            width: 320,
            pointerEvents: 'auto'
          }}
        >
          <div className="vlm-surface-card overflow-hidden">
            <div className="px-4 py-3.5">
              <div className="vlm-mono-caps mb-1.5 text-[9.5px] tracking-[0.16em] text-text-tertiary">
                {stepIdx + 1} / {steps.length}
              </div>
              <h3 className="text-[14.5px] font-medium text-text-primary">
                {step.title}
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-[1.55] text-text-secondary">
                {step.body}
              </p>
              {missing && (
                <p className="mt-2 text-[11px] text-text-muted">
                  This element isn't visible right now — open the relevant pane and continue.
                </p>
              )}
            </div>
            <div className="flex items-center gap-1 border-t border-border-faint px-2.5 py-2">
              <button
                type="button"
                onClick={skip}
                className="rounded px-2 py-1 text-[11px] text-text-muted transition-colors hover:text-text-secondary"
                title="Skip the tour"
              >
                Skip
              </button>
              <span className="ml-auto flex items-center gap-1">
                {steps.map((_, i) => (
                  <span
                    key={i}
                    className="h-1 w-1 rounded-full transition-colors"
                    style={{
                      backgroundColor:
                        i === stepIdx
                          ? 'var(--text-primary)'
                          : 'var(--text-muted)',
                      opacity: i === stepIdx ? 1 : 0.5
                    }}
                  />
                ))}
                <button
                  type="button"
                  onClick={nextStep}
                  className="ml-1.5 inline-flex items-center gap-1 rounded-md bg-text-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-text-primary transition-colors hover:bg-text-primary/15"
                >
                  {stepIdx === steps.length - 1 ? 'Done' : 'Next'}
                  {stepIdx < steps.length - 1 && <ArrowRight className="h-3 w-3" />}
                </button>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={skip}
            className="absolute right-2 top-2 rounded p-1 text-text-muted transition-colors hover:text-text-secondary"
            aria-label="Close tour"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}

function computeTipPos(
  rect: Rect,
  placement: 'top' | 'bottom' | 'left' | 'right'
): { top: number; left: number } {
  const TIP_WIDTH = 320;
  const TIP_HEIGHT_EST = 160;
  const PAD = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  switch (placement) {
    case 'top':
      return clamp(
        {
          top: rect.top - TIP_HEIGHT_EST - PAD,
          left: rect.left + rect.width / 2 - TIP_WIDTH / 2
        },
        TIP_WIDTH,
        TIP_HEIGHT_EST,
        vw,
        vh
      );
    case 'bottom':
      return clamp(
        {
          top: rect.top + rect.height + PAD,
          left: rect.left + rect.width / 2 - TIP_WIDTH / 2
        },
        TIP_WIDTH,
        TIP_HEIGHT_EST,
        vw,
        vh
      );
    case 'left':
      return clamp(
        {
          top: rect.top + rect.height / 2 - TIP_HEIGHT_EST / 2,
          left: rect.left - TIP_WIDTH - PAD
        },
        TIP_WIDTH,
        TIP_HEIGHT_EST,
        vw,
        vh
      );
    case 'right':
      return clamp(
        {
          top: rect.top + rect.height / 2 - TIP_HEIGHT_EST / 2,
          left: rect.left + rect.width + PAD
        },
        TIP_WIDTH,
        TIP_HEIGHT_EST,
        vw,
        vh
      );
  }
}

function clamp(
  pos: { top: number; left: number },
  w: number,
  h: number,
  vw: number,
  vh: number
): { top: number; left: number } {
  const PAD = 12;
  return {
    top: Math.max(PAD, Math.min(vh - h - PAD, pos.top)),
    left: Math.max(PAD, Math.min(vw - w - PAD, pos.left))
  };
}
