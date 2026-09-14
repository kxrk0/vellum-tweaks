import { useEffect, useRef, useState } from 'react';
import { MousePointer2 } from 'lucide-react';
import { useAgentCursor, CURSOR_LINGER_MS } from '@/stores/agent-cursor';

/**
 * AgentCursor — the agent's hand on the page, drawn over it.
 *
 * It sits in the panel, not in the page: injecting a cursor into the guest
 * would mean writing into someone else's DOM, surviving navigations, and
 * fighting the page's own stacking. The overlay only needs the point and the
 * viewport it was measured in, which the browser bridge already has when it
 * resolves a selector.
 *
 * Soft on purpose — a halo that glides and a ring that lands. It reports what
 * happened; it must not read as a control the user can grab, so nothing here
 * takes pointer events.
 */
export function AgentCursor() {
  const point = useAgentCursor((s) => s.point);
  const hide = useAgentCursor((s) => s.hide);
  const layerRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // The layer's own size, for the guest→panel mapping. Measured rather than
  // assumed: the rail is resizable and the guest may be zoomed. The layer is
  // ALWAYS mounted so this can measure — a component that returns null until
  // it has a size never gets one.
  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const read = (): void => setBox({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Gone after the work stops. A pointer left on screen would read as the
  // agent still being in there.
  useEffect(() => {
    if (!point) return;
    const id = setTimeout(() => hide(), CURSOR_LINGER_MS);
    return () => clearTimeout(id);
  }, [point, hide]);

  const visible = point !== null && box.w > 0 && box.h > 0;
  // Scale rather than trust: a zoomed guest reports its own viewport, and the
  // panel is a different size on every drag of the rail.
  const scaleX = point && point.vw > 0 ? box.w / point.vw : 1;
  const scaleY = point && point.vh > 0 ? box.h / point.vh : 1;
  const left = point ? Math.max(0, Math.min(box.w, point.x * scaleX)) : 0;
  const top = point ? Math.max(0, Math.min(box.h, point.y * scaleY)) : 0;

  return (
    <div ref={layerRef} className="vlm-agent-cursor-layer" aria-hidden>
      {visible && (
        <div
          className="vlm-agent-cursor"
          style={{ transform: `translate3d(${left}px, ${top}px, 0)` }}
          data-phase={point.phase}
        >
          <span className="vlm-agent-cursor-halo" />
          {point.phase !== 'move' && (
            // Keyed on the nonce so a second click at the same point rings
            // again instead of sitting there already faded.
            <span key={point.nonce} className="vlm-agent-cursor-ring" />
          )}
          <MousePointer2 className="vlm-agent-cursor-mark" strokeWidth={1.6} />
        </div>
      )}
    </div>
  );
}
