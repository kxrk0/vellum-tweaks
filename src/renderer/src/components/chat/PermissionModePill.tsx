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
    tagline: 'Confirm edits, commands, network.',
    icon: Hand,
  },
  {
    mode: 'accept-edits',
    label: 'Approve for me',
    short: 'Auto',
    tagline: 'Auto-approve edits; ask if risky.',
    icon: ShieldCheck,
  },
  {
    mode: 'bypass-permissions',
    label: 'Bypass permissions',
    short: 'Bypass',
    tagline: 'Run everything, never ask.',
    icon: Zap,
    hot: true,
  },
];

// ── Pill ──────────────────────────────────────────────────────────────────────

const PANEL_WIDTH = 240;
const PANEL_MAX_HEIGHT = 320;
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
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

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
      const panelHeight = panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT;
      const vh = window.innerHeight;
      const availableAbove = trigger.top - TRIGGER_GAP - VIEWPORT_PADDING;
      const finalHeight = Math.max(120, Math.min(PANEL_MAX_HEIGHT, availableAbove));
      const top = Math.max(
        VIEWPORT_PADDING,
        trigger.top - TRIGGER_GAP - Math.min(panelHeight, finalHeight)
      );
      // Align left edges so the popover blooms upward from the trigger.
      const left = Math.max(VIEWPORT_PADDING, trigger.left);
      setPos({ top, left, maxHeight: finalHeight });
      void vh;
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
        <Icon
          className={`h-3 w-3 shrink-0 ${current.hot ? 'text-[var(--perm-bypass)]' : ''}`}
          strokeWidth={2}
        />
        <span className="vlm-perm-pill-label">{current.short}</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-70" strokeWidth={2} />
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          className={['vlm-popover-card overflow-y-auto py-1', !pos && 'invisible'].join(' ')}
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
                onClick={() => {
                  void setMode(opt.mode);
                  setOpen(false);
                }}
                className={['vlm-popover-item', isSelected && 'is-active'].join(' ')}
              >
                <ItemIcon
                  className={[
                    'mt-[2px] h-3.5 w-3.5 shrink-0',
                    opt.hot ? 'text-[var(--perm-bypass)]' : 'text-text-tertiary',
                  ].join(' ')}
                  strokeWidth={1.85}
                />
                <div className="min-w-0 flex-1">
                  <div className="vlm-popover-item-label">{opt.label}</div>
                  <div className="vlm-popover-item-tagline">{opt.tagline}</div>
                </div>
                {isSelected && (
                  <Check
                    className="mt-[3px] h-3 w-3 shrink-0 text-text-primary"
                    strokeWidth={2.5}
                  />
                )}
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
