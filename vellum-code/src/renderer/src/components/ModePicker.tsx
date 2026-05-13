import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bug,
  ChevronDown,
  Compass,
  Eye,
  Feather,
  FlaskConical,
  Hourglass,
  Infinity as InfinityIcon,
  LayoutGrid,
  ListTodo,
  MessageCircle,
  Search,
  Wrench
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { MODES, type ModeId, type ModeGroup } from '@/lib/types';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';

const ICONS: Record<string, typeof Bug> = {
  Bug,
  Compass,
  Eye,
  Feather,
  FlaskConical,
  Hourglass,
  Infinity: InfinityIcon,
  LayoutGrid,
  ListTodo,
  MessageCircle,
  Search,
  Wrench
};

const GROUP_LABELS: Record<ModeGroup, string> = {
  core:    'Modes',
  persona: 'Personas',
  tone:    'Tone'
};

interface Props {
  className?: string;
  /** Strip the text label from the trigger so only the icon + chevron
   *  remain. Used by the chat input when the host panel is too narrow
   *  to fit the full layout. */
  compact?: boolean;
}

/**
 * Mode picker — 12 modes grouped as Modes / Personas / Tone.
 *
 * Dropdown is CSS-positioned via `absolute bottom-full` so it always opens
 * upward from the trigger pill (no Popover viewport flip). Internal scroll
 * if content overflows the 320px maxHeight.
 */
const PANEL_WIDTH = 220;
const PANEL_MAX_HEIGHT = 320;
const TRIGGER_GAP = 8;
const VIEWPORT_PADDING = 8;

export function ModePicker({ className, compact = false }: Props) {
  const mode = useChat((s) => s.mode);
  const setMode = useChat((s) => s.setMode);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  const active = MODES.find((m) => m.id === mode) ?? MODES[0]!;
  const ActiveIcon = ICONS[active.icon] ?? InfinityIcon;

  // Compute portal panel position above the trigger, clamped to viewport.
  const place = (): void => {
    const trigger = triggerRef.current?.getBoundingClientRect();
    const panelHeight = panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT;
    if (!trigger) return;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const availableAbove = trigger.top - TRIGGER_GAP - VIEWPORT_PADDING;
    const finalHeight = Math.max(120, Math.min(PANEL_MAX_HEIGHT, availableAbove));
    const top = Math.max(VIEWPORT_PADDING, trigger.top - TRIGGER_GAP - Math.min(panelHeight, finalHeight));
    const desiredLeft = trigger.left;
    const maxLeft = Math.max(VIEWPORT_PADDING, vw - PANEL_WIDTH - VIEWPORT_PADDING);
    const left = Math.max(VIEWPORT_PADDING, Math.min(maxLeft, desiredLeft));
    setPos({ top, left, maxHeight: finalHeight });
  };

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    place();
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Re-place on resize / scroll.
  useEffect(() => {
    if (!open) return;
    const onChange = () => place();
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handlePick = (id: ModeId): void => {
    setMode(id);
    host.send({ type: 'change-mode', mode: id });
    setOpen(false);
  };

  // Build ordered group sections preserving MODES array order
  const groups: ModeGroup[] = ['core', 'persona', 'tone'];
  const grouped = groups.map((g) => ({
    group: g,
    label: GROUP_LABELS[g],
    items: MODES.filter((m) => m.group === g)
  }));

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={compact ? `Mode: ${active.label}` : undefined}
        className={cn(
          'vlm-soft-pill inline-flex h-7 shrink-0 items-center gap-1 text-[12px] font-medium text-text-primary',
          compact ? 'w-7 justify-center' : 'gap-1.5 px-2.5',
          className
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <ActiveIcon
          className="h-3.5 w-3.5 shrink-0 text-text-secondary"
          strokeWidth={1.75}
        />
        {!compact && <span className="truncate">{active.label}</span>}
        {!compact && (
          <ChevronDown
            className={cn(
              'h-3 w-3 shrink-0 text-text-tertiary transition-transform duration-200',
              open && 'rotate-180'
            )}
          />
        )}
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          role="listbox"
          className={cn(
            'vlm-popover-card overflow-y-auto py-1',
            !pos && 'invisible'
          )}
          style={{
            position: 'fixed',
            top: pos?.top ?? 0,
            left: pos?.left ?? 0,
            width: PANEL_WIDTH,
            maxHeight: pos?.maxHeight ?? PANEL_MAX_HEIGHT,
            zIndex: 1000
          }}
        >
          {grouped.map(({ group, label, items }, gi) => (
            <div key={group}>
              {gi > 0 && <div className="vlm-popover-divider" aria-hidden />}
              <span className="vlm-popover-section-label">{label}</span>
              {items.map((m) => {
                const Icon = ICONS[m.icon] ?? InfinityIcon;
                const isActive = m.id === mode;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => handlePick(m.id)}
                    className={cn('vlm-popover-item', isActive && 'is-active')}
                  >
                    {isActive && <span aria-hidden className="vlm-popover-item-accent" />}
                    <Icon
                      className={cn(
                        'mt-[2px] h-3.5 w-3.5 shrink-0',
                        isActive ? 'text-text-primary' : 'text-text-tertiary'
                      )}
                      strokeWidth={1.75}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="vlm-popover-item-label">{m.label}</div>
                      <div className="vlm-popover-item-tagline truncate">{m.tagline}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
