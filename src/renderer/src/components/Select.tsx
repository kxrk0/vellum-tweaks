import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { anchoredMenuStyle } from '@/lib/open-direction';

/**
 * Select — the app's own list box, in the register of every other menu it
 * draws (the project switch, the branch menu): a pill trigger, and at the
 * document root a fixed panel on the elevated surface with a strong border,
 * one row an option, a check on the chosen one. It replaces the native
 * <select>, whose dropdown Chromium paints in the system's own blue
 * (user screenshot 2026-09-06). Arrow keys move, Enter picks, Escape closes.
 */
export interface SelectOption {
  value: string;
  label: string;
  /** A quieter second line — a hint, a path, a price. */
  hint?: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  className?: string;
  /** Width of the panel; the trigger sizes to its content or `className`. */
  menuWidth?: number;
  'aria-label'?: string;
  disabled?: boolean;
}

const DEFAULT_MENU_WIDTH = 220;

export function Select({ value, onChange, options, className, menuWidth = DEFAULT_MENU_WIDTH, disabled, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? null;

  const show = (): void => {
    if (disabled) return;
    setPlace(anchoredMenuStyle(triggerRef.current, menuWidth));
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => {
      const inside = triggerRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node);
      if (!inside) setOpen(false);
    };
    const keys = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const o = options[active];
        if (o) { onChange(o.value); setOpen(false); triggerRef.current?.focus(); }
      }
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', keys);
    menuRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', keys);
    };
  }, [open, active, options, onChange]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cn('vlm-select', open && 'is-open', className)}
        onClick={() => (open ? setOpen(false) : show())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={rest['aria-label']}
        disabled={disabled}
      >
        <span className="vlm-select-label">{current?.label ?? value}</span>
        <ChevronDown size={11} strokeWidth={2} className="vlm-select-chev" aria-hidden />
      </button>
      {open && createPortal(
        <div ref={menuRef} className={cn('vlm-select-menu', 'top' in place && 'is-down')} style={place} role="listbox">
          {options.map((o, i) => {
            const chosen = o.value === value;
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={chosen}
                data-active={i === active ? 'true' : undefined}
                className={cn('vlm-select-row', chosen && 'is-current', i === active && 'is-active')}
                onMouseEnter={() => setActive(i)}
                onClick={() => { onChange(o.value); setOpen(false); }}
              >
                <span className="vlm-select-row-text">
                  <span className="vlm-select-row-label">{o.label}</span>
                  {o.hint && <span className="vlm-select-row-hint">{o.hint}</span>}
                </span>
                {chosen && <Check size={11} strokeWidth={2} aria-hidden />}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
}
