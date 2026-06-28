import { useState, useRef, useEffect, useLayoutEffect, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Pin } from 'lucide-react';
import { useLayout } from '@/stores/layout';
import { SIDEBAR_TABS } from './sidebar-tabs';
import { cn } from '@/lib/cn';

const PANEL_WIDTH = 260;
const PANEL_MAX_HEIGHT = 380;
const TRIGGER_GAP = 4;
const VIEWPORT_PADDING = 8;

export function SidebarHeader(): ReactElement {
  const activeTab = useLayout((s) => s.leftPaneTab);
  const setActiveTab = useLayout((s) => s.setLeftPaneTab);
  const pinned = useLayout((s) => s.pinnedSidebarTabs);
  const pinTab = useLayout((s) => s.pinSidebarTab);
  const unpinTab = useLayout((s) => s.unpinSidebarTab);

  const [menuOpen, setMenuOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  // Compute portal panel position relative to chevron — prefer below, flip up if no room.
  const place = (): void => {
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (!trigger) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelHeight = panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT;

    const spaceBelow = vh - trigger.bottom - TRIGGER_GAP - VIEWPORT_PADDING;
    const spaceAbove = trigger.top - TRIGGER_GAP - VIEWPORT_PADDING;
    const placeBelow = spaceBelow >= Math.min(panelHeight, 200) || spaceBelow >= spaceAbove;

    const finalHeight = Math.max(
      160,
      Math.min(PANEL_MAX_HEIGHT, placeBelow ? spaceBelow : spaceAbove)
    );

    const top = placeBelow
      ? trigger.bottom + TRIGGER_GAP
      : Math.max(VIEWPORT_PADDING, trigger.top - TRIGGER_GAP - Math.min(panelHeight, finalHeight));

    // Right-align under chevron — but clamp to viewport.
    const desiredLeft = trigger.right - PANEL_WIDTH;
    const maxLeft = Math.max(VIEWPORT_PADDING, vw - PANEL_WIDTH - VIEWPORT_PADDING);
    const left = Math.max(VIEWPORT_PADDING, Math.min(maxLeft, desiredLeft));

    setPos({ top, left, maxHeight: finalHeight });
  };

  useLayoutEffect(() => {
    if (!menuOpen) {
      setPos(null);
      return;
    }
    place();
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen]);

  // Re-place on resize / scroll.
  useEffect(() => {
    if (!menuOpen) return;
    const onChange = (): void => place();
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (triggerRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const pinnedTabs = pinned
    .map((id) => SIDEBAR_TABS.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => t !== undefined);

  return (
    <div className="vlm-sidebar-header">
      <div className="vlm-sidebar-icon-row">
        {pinnedTabs.map((tab) => {
          const Icon = tab.icon;
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              className={cn('vlm-sidebar-icon-btn', active && 'is-active')}
              title={tab.shortcut ? `${tab.label} (${tab.shortcut})` : tab.label}
              aria-label={tab.shortcut ? `${tab.label} (${tab.shortcut})` : tab.label}
              aria-pressed={active}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={15} />
            </button>
          );
        })}
        <button
          ref={triggerRef}
          type="button"
          className={cn('vlm-sidebar-chevron', menuOpen && 'is-open')}
          onClick={() => setMenuOpen((o) => !o)}
          title="Show more tabs"
          aria-label="Show more sidebar tabs"
          aria-expanded={menuOpen}
        >
          <ChevronDown size={13} strokeWidth={2.2} />
        </button>
      </div>

      {menuOpen && createPortal(
        <div
          ref={panelRef}
          className={cn('vlm-sidebar-menu', !pos && 'invisible')}
          style={{
            position: 'fixed',
            top: pos?.top ?? 0,
            left: pos?.left ?? 0,
            width: PANEL_WIDTH,
            maxHeight: pos?.maxHeight ?? PANEL_MAX_HEIGHT,
            overflowY: 'auto',
            zIndex: 1000
          }}
        >
          {SIDEBAR_TABS.map((tab) => {
            const Icon = tab.icon;
            const isPinned = pinned.includes(tab.id);
            const isActive = tab.id === activeTab;
            return (
              <div
                key={tab.id}
                className={cn('vlm-sidebar-menu-row', isActive && 'is-active')}
              >
                <button
                  type="button"
                  className="vlm-sidebar-menu-item"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setMenuOpen(false);
                  }}
                >
                  <Icon size={14} className="shrink-0" />
                  <span className="vlm-sidebar-menu-label truncate">{tab.label}</span>
                  {tab.shortcut && (
                    <span className="vlm-sidebar-menu-shortcut shrink-0">{tab.shortcut}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={cn('vlm-sidebar-pin', isPinned && 'is-pinned')}
                  onClick={() => (isPinned ? unpinTab(tab.id) : pinTab(tab.id))}
                  title={isPinned ? 'Unpin' : 'Pin'}
                  aria-label={isPinned ? `Unpin ${tab.label}` : `Pin ${tab.label}`}
                >
                  <Pin size={11} />
                </button>
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}
