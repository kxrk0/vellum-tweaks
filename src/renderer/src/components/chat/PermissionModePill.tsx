import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Hand, ShieldCheck, Zap, ChevronDown, Check } from 'lucide-react';
import { usePermissions } from '@/stores/permissions';
import type { PermissionMode } from '@shared/types';

// ── Mode metadata ─────────────────────────────────────────────────────────────

interface ModeOption {
  mode: PermissionMode;
  label: string;
  /** The word on the trigger. The menu explains; the composer row only names. */
  short: string;
  /** Two or three words. The icon carries the rest. */
  tagline: string;
  icon: typeof Hand;
  /** Hot state applies a warning-tinted treatment to the trigger pill. */
  hot?: boolean;
}

// Approval tiers — Codex/Claude register. The agent always runs at full
// autonomy (all tools); these only govern *approval*, not capability. `plan`
// is intentionally absent — Vellum Code is agent-only, there is no read-only
// mode to opt into here.
const MODES: ModeOption[] = [
  {
    mode: 'ask',
    label: 'Ask for approval',
    short: 'Ask',
    tagline: 'Confirm every step',
    icon: Hand,
  },
  {
    mode: 'accept-edits',
    label: 'Approve for me',
    short: 'Auto',
    tagline: 'Edits auto · risk asks',
    icon: ShieldCheck,
  },
  {
    mode: 'bypass-permissions',
    label: 'Bypass permissions',
    short: 'Bypass',
    tagline: 'Never ask',
    icon: Zap,
    hot: true,
  },
];

// ── Pill ──────────────────────────────────────────────────────────────────────

const PANEL_WIDTH = 214;
const PANEL_MAX_HEIGHT = 260;
const TRIGGER_GAP = 8;
const VIEWPORT_PADDING = 8;

function PermissionModePillInner() {
  const mode = usePermissions((s) => s.mode);
  const hydrated = usePermissions((s) => s.hydrated);
  const setMode = usePermissions((s) => s.setMode);
  const init = usePermissions((s) => s.init);

  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<
    { top: number; left: number; maxHeight: number } | null
  >(null);

  useEffect(() => {
    let off: (() => void) | undefined;
    init().then((fn) => { off = fn; }).catch(() => {});
    return () => { off?.(); };
  }, [init]);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    function placeNow(): void {
      const trigger = triggerRef.current?.getBoundingClientRect();
      if (!trigger) return;
      const panelHeight = Math.min(panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT, PANEL_MAX_HEIGHT);
      // The menu drops from its trigger, always (user call). The composer sits
      // near the floor of the window, so a naive "flip when it doesn't fit"
      // rule would put it back above the pill on every conversation screen.
      // Instead it opens downward and, if the floor is in the way, slides up
      // just enough to fit on screen — it still reads as belonging to the
      // pill, and it is never cut off.
      const maxHeight = Math.max(
        120,
        Math.min(PANEL_MAX_HEIGHT, window.innerHeight - 2 * VIEWPORT_PADDING)
      );
      const height = Math.min(panelHeight, maxHeight);
      const top = Math.max(
        VIEWPORT_PADDING,
        Math.min(
          trigger.bottom + TRIGGER_GAP,
          window.innerHeight - VIEWPORT_PADDING - height
        )
      );
      // Align left edges so the panel blooms out of the trigger.
      const left = Math.min(
        Math.max(VIEWPORT_PADDING, trigger.left),
        window.innerWidth - PANEL_WIDTH - VIEWPORT_PADDING
      );
      setPos({ top, left, maxHeight });
    }
    placeNow();
    const onResize = () => placeNow();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent): void {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = MODES.find((m) => m.mode === mode) ?? MODES[0]!;
  const Icon = current.icon;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={`Permission mode: ${current.label}`}
        style={{ opacity: hydrated ? 1 : 0.55 }}
        className={[
          'vlm-perm-pill app-region-no-drag',
          current.hot ? 'is-hot' : '',
          open ? 'is-open' : '',
        ].join(' ')}
      >
        {/* One ink for every tier (user call 2026-09-13). The amber marked
            Bypass on the trigger but nowhere else, so the same mode was a
            warning in the composer and a plain row in the menu below it. */}
        <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
        <span className="vlm-perm-pill-label">{current.short}</span>
        <ChevronDown className="vlm-perm-pill-caret h-3 w-3 shrink-0" strokeWidth={2} />
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          className={[
            'vlm-perm-menu',
            !pos && 'invisible',
          ].filter(Boolean).join(' ')}
          role="menu"
          style={{
            position: 'fixed',
            top: pos?.top ?? 0,
            left: pos?.left ?? 0,
            width: PANEL_WIDTH,
            maxHeight: pos?.maxHeight ?? PANEL_MAX_HEIGHT,
            zIndex: 1000,
          }}
        >
          {MODES.map((opt) => {
            const ItemIcon = opt.icon;
            const isSelected = opt.mode === mode;
            return (
              <button
                key={opt.mode}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  void setMode(opt.mode);
                  setOpen(false);
                }}
                className={['vlm-perm-item', isSelected ? 'is-active' : ''].join(' ')}
              >
                {/* The icon is the row's weight; the words are the caption. */}
                <span className="vlm-perm-item-well" aria-hidden>
                  <ItemIcon size={14} strokeWidth={1.75} />
                </span>
                <span className="vlm-perm-item-text">
                  <span className="vlm-perm-item-label">{opt.label}</span>
                  <span className="vlm-perm-item-tagline">{opt.tagline}</span>
                </span>
                <Check
                  className="vlm-perm-item-check"
                  size={13}
                  strokeWidth={2.25}
                  aria-hidden
                />
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
}

// Subscribes only to the permission store — never to the draft. Memoised so a
// composer keystroke (which re-renders ChatInput) doesn't re-run this pill.
export const PermissionModePill = memo(PermissionModePillInner);
