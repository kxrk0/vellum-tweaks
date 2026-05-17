import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@renderer/lib/cn';
import { IndexNumeral } from './IndexNumeral';

interface Props {
  /** Chapter number — shown at top in a chip. */
  chapter: number;
  /** Chapter label, e.g. "AĞ", "OYUN". Mono caps. */
  label: string;
  /** Optional bottom marginalia (italic notes), e.g. ["12 ENTRY", "3 ACTIVE"]. */
  notes?: string[];
  /** Optional extra slot at the very bottom of the rail (e.g. small action button). */
  footer?: ReactNode;
}

/**
 * Sticky 88px left margin column anchoring a page. Houses a chapter chip,
 * a vertical scroll-progress hairline that fills as the main scroll area
 * advances, and italic marginalia below.
 *
 * Listens to its closest scrollable parent (looks for `<main>`) so it stays
 * in sync with content scrolling rather than the (non-scrolling) document.
 */
export function MarginRail({ chapter, label, notes, footer }: Props) {
  const [progress, setProgress] = useState(0); // 0..1

  useEffect(() => {
    const scrollEl = document.querySelector('main') as HTMLElement | null;
    if (!scrollEl) return;
    const onScroll = () => {
      const max = scrollEl.scrollHeight - scrollEl.clientHeight;
      const ratio = max > 0 ? scrollEl.scrollTop / max : 0;
      setProgress(Math.min(1, Math.max(0, ratio)));
    };
    onScroll();
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollEl.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <aside
      className={cn(
        'sticky top-0 hidden shrink-0 self-start py-8 lg:flex',
        'flex-col items-stretch'
      )}
      style={{ width: 88 }}
      aria-hidden
    >
      {/* Chapter chip */}
      <div className="vlm-spread-in vlm-spread-in-1 mb-6 flex flex-col gap-1.5">
        <IndexNumeral value={chapter} size="md" />
        <span
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.28em] text-text-tertiary"
        >
          {label}
        </span>
      </div>

      {/* Vertical scroll progress rail */}
      <div className="vlm-spread-in vlm-spread-in-2 relative mb-6 h-[160px] w-px self-start">
        <div
          aria-hidden
          className="absolute inset-y-0 left-0 w-px"
          style={{ background: 'rgba(255, 255, 255, 0.12)' }}
        />
        <div
          aria-hidden
          className="absolute left-0 top-0 w-px transition-[height] duration-200 ease-out"
          style={{
            height: `${progress * 100}%`,
            background:
              'linear-gradient(180deg, rgba(255, 255, 255, 0.85), rgba(255, 255, 255, 0.6))',
            boxShadow: '0 0 8px rgba(255, 255, 255, 0.35)'
          }}
        />
      </div>

      {/* Marginalia notes */}
      {notes && notes.length > 0 && (
        <div className="vlm-spread-in vlm-spread-in-3 flex flex-col gap-1.5 text-[10px] font-mono uppercase tracking-[0.16em] text-text-muted">
          {notes.map((n, i) => (
            <span key={i}>{n}</span>
          ))}
        </div>
      )}

      {footer && <div className="mt-auto">{footer}</div>}
    </aside>
  );
}
