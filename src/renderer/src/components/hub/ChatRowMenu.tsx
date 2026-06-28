import { useEffect, useRef, type ReactElement } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface ChatRowMenuItem {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  danger?: boolean;
}

interface Props {
  x: number;
  y: number;
  /** Menu rows in order; the string `'separator'` renders a divider. */
  items: Array<ChatRowMenuItem | 'separator'>;
  onClose: () => void;
}

/**
 * Position-anchored right-click menu for sidebar chat rows. Reuses the
 * `vlm-session-context-*` styling already defined for the session strip
 * so the two menus look identical. Closes on outside-click / Escape and
 * clamps itself to the viewport.
 */
export function ChatRowMenu({ x, y, items, onClose }: Props): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.right > window.innerWidth) el.style.left = `${window.innerWidth - rect.width - 8}px`;
    if (rect.bottom > window.innerHeight) el.style.top = `${window.innerHeight - rect.height - 8}px`;
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="vlm-session-context-menu"
      style={{ top: y, left: x }}
      role="menu"
    >
      {items.map((item, i) =>
        item === 'separator' ? (
          <div key={`sep-${i}`} className="vlm-session-context-sep" role="separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={cn('vlm-session-context-item', item.danger && 'is-danger')}
            onClick={() => { item.onClick(); onClose(); }}
          >
            <item.icon className="vlm-session-context-icon" />
            {item.label}
          </button>
        )
      )}
    </div>
  );
}
