import { useCallback, useRef } from 'react';

interface Props {
  orientation: 'vertical' | 'horizontal';
  /** Current size in pixels of the pane this handle controls. */
  value: number;
  min: number;
  max: number;
  /** Fired continuously during drag and on release. */
  onChange: (next: number) => void;
  /**
   * Invert the drag delta direction. Use for panes on the RIGHT side of
   * the layout (chat): dragging LEFT should increase width, not decrease.
   * Use for panes at the BOTTOM (terminal): dragging UP should increase
   * height.
   */
  invert?: boolean;
}

/**
 * A 4px-wide (vertical) or 4px-tall (horizontal) drag handle between two
 * panes. Uses the Pointer Events API for capture semantics so the drag
 * continues even if the pointer leaves the element.
 *
 * Visual treatment: 1px hairline centred in a 4px hit zone. Three states —
 * idle (--border-faint), hover (--border-default + faint tint), active drag
 * (brighter line + stronger tint).
 */
export function ResizeHandle({ orientation, value, min, max, onChange, invert = false }: Props) {
  const isVertical = orientation === 'vertical';
  const dragState = useRef<{ startPos: number; startValue: number } | null>(null);
  const elRef = useRef<HTMLDivElement>(null);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const el = elRef.current;
      if (!el) return;

      dragState.current = {
        startPos: isVertical ? e.clientX : e.clientY,
        startValue: value
      };

      el.setPointerCapture(e.pointerId);
      el.classList.add('is-dragging');

      document.body.style.cursor = isVertical ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';
    },
    [isVertical, value]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragState.current) return;
      const delta = (isVertical ? e.clientX : e.clientY) - dragState.current.startPos;
      const next = clamp(dragState.current.startValue + (invert ? -delta : delta));
      onChange(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isVertical, invert, onChange, min, max]
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragState.current) return;
      const el = elRef.current;
      el?.releasePointerCapture(e.pointerId);
      el?.classList.remove('is-dragging');
      dragState.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    },
    []
  );

  return (
    <div
      ref={elRef}
      className={`vlm-resize-handle ${isVertical ? 'vlm-resize-handle--vertical' : 'vlm-resize-handle--horizontal'}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="separator"
      aria-orientation={orientation}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
    />
  );
}
