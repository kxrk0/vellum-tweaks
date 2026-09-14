import { memo, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Brain, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { REMARK_PLUGINS, THINKING_MARKDOWN } from './markdown-config';

/**
 * Reasoning, everywhere it appears.
 *
 * One component, because the transcript shows a thought in two places — above
 * an answer, and inside the run of steps that produced it — and they were two
 * different things on screen: a panel in one, a single clipped line with an
 * icon in the other (user screenshot 2026-09-14, "thinking raw hala aynı").
 *
 * The shape is the reference the user matched it to: a mark, a label and a
 * chevron on one line, and under it a bounded panel the thought scrolls
 * inside, with a fade at the foot while there is more below.
 *
 * The brain is the mark. It was dropped for a day to match a screenshot that
 * had none, which left reasoning as the one thing in the transcript with no
 * mark at all — every other row leads with one, and the column read as a
 * stray line (user call 2026-09-14). It sits in the same 14px slot the step
 * rows use, so the thought lands in their column rather than beside it.
 */
/**
 * How much of a still-arriving thought is in the DOM.
 *
 * The panel is 208px tall and pinned to the bottom while the thought streams,
 * so everything above the fold is laid out and never seen. A model that
 * reasons for a page put thousands of words through layout on every chunk —
 * the whole text, sixty times a second. The tail is what is being read; the
 * rest arrives the moment the thought settles, which is also the only moment
 * anyone scrolls up through it.
 */
/**
 * How much of a streaming thought is mounted.
 *
 * The panel is 208px of 12.5px text — about fourteen lines, call it a
 * thousand characters — and while the model writes, the body is pinned to the
 * tail, so nothing above the fold is being read. Every character mounted is
 * one the browser lays out again on every frame of the stream. The whole
 * thought is still there the moment it settles.
 */
const STREAMING_TAIL_CHARS = 1600;

/**
 * Is the foot fade earned?
 *
 * Settled: only when something is actually below the fold — a fade over the
 * last line of a three-line thought dims it for nothing.
 *
 * Streaming: whenever the text overflows at all. The body is pinned to the
 * tail while the model writes, so by the scroll test there is never anything
 * below and the fade would never appear — but the panel IS a window onto text
 * that keeps coming, and the soft bottom edge is what says so (user call
 * 2026-09-14, with the reference).
 */
function overflowing(el: HTMLElement, streaming: boolean): boolean {
  const hidden = el.scrollHeight - el.clientHeight;
  if (hidden <= 8) return false;
  return streaming || hidden - el.scrollTop > 8;
}

function ThoughtDisclosureInner({
  label,
  text,
  streaming,
  open,
  onToggle,
  className,
}: {
  /** What the header says — "Thought for 6s", or a live ticker. */
  label: React.ReactNode;
  text: string;
  streaming: boolean;
  open: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const tt = useT();
  const bodyRef = useRef<HTMLDivElement>(null);

  /**
   * Is there more below the fold?
   *
   * The foot fade says "there is more here", and a fade that is always on says
   * it when the reasoning is three lines and nothing is hidden — dimming the
   * last line for no reason. So it is measured.
   */
  const [hasMore, setHasMore] = useState(false);

  /**
   * One rAF, one layout read, at most every 120ms.
   *
   * This used to read `scrollHeight`/`clientHeight` and write `scrollTop`
   * straight out of an effect that ran on EVERY streamed chunk. Reading a
   * layout property right after React mutated the DOM forces a synchronous
   * reflow, so a thought arriving at 60 chunks a second bought 60 forced
   * layouts a second on a growing text node — which is the app going heavy the
   * moment reasoning appears (user report 2026-09-14). Now the read happens
   * inside a frame the browser was going to lay out anyway, and no more than
   * eight times a second; the follow-the-tail write rides in the same frame.
   */
  const frame = useRef(0);
  const lastRun = useRef(0);
  useEffect(() => {
    if (!open) return;
    const now = Date.now();
    const wait = Math.max(0, 120 - (now - lastRun.current));
    const schedule = (): void => {
      frame.current = requestAnimationFrame(() => {
        lastRun.current = Date.now();
        const el = bodyRef.current;
        if (!el) return;
        if (streaming) el.scrollTop = el.scrollHeight;
        setHasMore(overflowing(el, streaming));
      });
    };
    if (wait === 0) {
      schedule();
      return () => cancelAnimationFrame(frame.current);
    }
    const id = window.setTimeout(schedule, wait);
    return () => {
      window.clearTimeout(id);
      cancelAnimationFrame(frame.current);
    };
  }, [text, open, streaming]);

  // While it streams, only the tail is mounted (see STREAMING_TAIL_CHARS).
  const shown =
    streaming && text.length > STREAMING_TAIL_CHARS
      ? `…${text.slice(-STREAMING_TAIL_CHARS)}`
      : text;

  // A scroll by hand answers the same question, and it is already a frame the
  // browser is in.
  const onScroll = (): void => {
    const el = bodyRef.current;
    if (!el) return;
    setHasMore(overflowing(el, streaming));
  };

  return (
    <div className={cn('vlm-think', className)}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={open ? tt('msg.collapseThinking') : tt('msg.expandThinking')}
        aria-expanded={open}
        className="vlm-think-head"
      >
        <Brain className="vlm-think-icon" strokeWidth={1.7} aria-hidden />
        <span className={cn('vlm-think-label', streaming && 'vlm-live-label')}>{label}</span>
        <ChevronDown className={cn('vlm-think-chev', open && 'is-open')} strokeWidth={2} aria-hidden />
      </button>

      {/* Always mounted, grown and shrunk on the grid-rows trick so the height
          transition needs no measurement of the content. */}
      <div className={cn('vlm-think-collapse', open && 'is-open')} aria-hidden={!open}>
        <div className="vlm-think-clip">
          <div className={cn('vlm-think-panel', hasMore && 'has-more')}>
            <div ref={bodyRef} className="vlm-think-body" onScroll={onScroll}>
              <div className="vlm-think-prose">
                {/* While streaming, render raw text — re-parsing the full
                    growing markdown on every thinking-delta is O(n²) and was
                    the main cause of the "Thought for …" stutter. Parse to
                    markdown once, after the stream settles. */}
                {streaming ? (
                  <div className="vlm-think-raw">{shown}</div>
                ) : (
                  <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={THINKING_MARKDOWN}>
                    {text}
                  </ReactMarkdown>
                )}
                {streaming && <span className="vlm-caret" />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Memoised on purpose. A thought streams inside the run that produced it, and
 * without this every chunk re-rendered every step row beside it.
 */
export const ThoughtDisclosure = memo(ThoughtDisclosureInner);
