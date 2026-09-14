import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { REMARK_PLUGINS, ANSWER_MARKDOWN } from './markdown-config';
import { useStreamedMarkdown, StreamedBody } from './streamed-markdown';
import { ThoughtDisclosure } from './ThoughtDisclosure';

/**
 * Assistant body pieces — split out of MessageBubble (slice 2 of the file
 * split): the collapsible ThinkingBlock (+ its 250ms ticker), the streaming
 * AssistantText with smooth reveal / stable-prefix memoization / long-text
 * fold. All streaming-performance
 * rationale comments travel with the code.
 */

export function ThinkingBlock({
  text,
  streaming,
  startedAt,
  endedAt
}: {
  text: string;
  streaming: boolean;
  startedAt?: number;
  endedAt?: number;
}) {
  const tt = useT();
  // Auto-open while streaming; manual click sticks.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  // Global Cmd+E / Ctrl+E toggle dispatches vlm:toggle-thinking with an
  // explicit boolean. Each block adopts the new value as its override so
  // every thinking pane flips together on one shortcut.
  useEffect(() => {
    function onToggle(e: Event): void {
      const want = (e as CustomEvent<{ open: boolean }>).detail?.open;
      if (typeof want === 'boolean') setOpenOverride(want);
    }
    window.addEventListener('vlm:toggle-thinking', onToggle);
    return () => window.removeEventListener('vlm:toggle-thinking', onToggle);
  }, []);
  const open = openOverride ?? streaming;

  // Final duration — only meaningful when the live turn actually recorded
  // timing. Reloaded sessions don't persist it, so the row just reads
  // "Thought" rather than inventing a fake "<1s".
  const hasTiming = startedAt != null;
  const staticDurationLabel = hasTiming
    ? formatDuration((endedAt ?? startedAt!) - startedAt!)
    : null;

  return (
    <ThoughtDisclosure
      label={
        streaming ? (
          <ThinkingTicker startedAt={startedAt ?? Date.now()} />
        ) : staticDurationLabel ? (
          tt('msg.thoughtFor', { duration: staticDurationLabel })
        ) : (
          tt('msg.thought')
        )
      }
      text={text}
      streaming={streaming}
      open={open}
      onToggle={() => setOpenOverride(!open)}
    />
  );
}



function formatDuration(ms: number): string {
  if (!ms) return '';
  if (ms < 1000) return `<1s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}m ${rem}s` : `${m}m`;
}

/**
 * Isolated 250ms-tick duration display for the streaming "Thinking…"
 * header. Owns its own setInterval so the parent ThinkingBlock — and
 * everything underneath it inside the AssistantMessage — doesn't
 * re-render four times per second purely to update a label.
 */
function ThinkingTicker({ startedAt }: { startedAt: number }) {
  const tt = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const label = formatDuration(now - startedAt);
  return <>{label ? tt('msg.thinkingFor', { duration: label }) : tt('msg.thinking')}</>;
}




/**
 * A block of the model's prose.
 *
 * Memoised, and that is load-bearing: the turn re-renders on every delta and
 * on every step its run takes, and each of those used to re-run this whole
 * pipeline — the reveal, the escape cleanup, the stable/tail split and a
 * ReactMarkdown pass — for every settled paragraph in the turn. The props are
 * the text, whether it streams, and a callback the turn already keeps stable,
 * so a settled block costs nothing once it is on screen.
 */
export const AssistantText = memo(function AssistantText({
  text,
  streaming,
  onRevealed,
}: {
  text: string;
  streaming: boolean;
  /** Fired once the LAST character is on screen — not when the stream ended.
   *  The turn's receipts wait for it. */
  onRevealed?: () => void;
}) {
  const tt = useT();
  // Reveal, cleanup and stable/tail split all live in the shared pipeline —
  // the summary card streams through the same one, so the two cannot drift.
  const streamSplit = useStreamedMarkdown(text, streaming);
  const display = streamSplit.display;
  const revealDone = streamSplit.revealDone;
  useEffect(() => {
    if (revealDone) onRevealed?.();
  }, [revealDone, onRevealed]);

  // Mini-TOC — settled answers with 5+ section headings get a folding
  // outline above the body. Fence-aware scan; click scrolls the matching
  // heading into view (expanding a folded long turn first).
  const rootRef = useRef<HTMLDivElement>(null);
  const toc = useMemo(() => {
    if (streaming) return null;
    const out: string[] = [];
    let inFence = false;
    for (const line of display.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const m = /^(#{2,3})\s+(.+)/.exec(line);
      if (m) out.push(m[2]!.replace(/[*_`]/g, '').trim());
    }
    return out.length >= 5 ? out : null;
  }, [display, streaming]);
  const [tocOpen, setTocOpen] = useState(false);
  const scrollToHeading = (idx: number): void => {
    const els = rootRef.current?.querySelectorAll('.vlm-md-h2, .vlm-md-h3');
    els?.[idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Shared markdown renderer — used for both full and split views so the
  // pipeline (REMARK_PLUGINS + ANSWER_MARKDOWN) is always identical.
  const renderMarkdown = (src: string, withCaret = false) => (
    <div className="prose-vellum vlm-md-root text-[15px] leading-[1.7] text-text-primary">
      {/* Always render through ReactMarkdown — including mid-stream — so
         bold / inline code / lists / fenced blocks visually settle the
         moment their markers appear, instead of waiting for the closing
         token. The agent-event coalescer in App.tsx already caps the
         delta firing rate at ~60Hz, and our `components` map + remark
         plugin list are module-level constants so react-markdown sees
         identical refs on every render and short-circuits work where
         it can. Code-block Shiki highlighting is itself async, so it
         naturally settles only when the streamed code stops changing. */}
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={ANSWER_MARKDOWN}
      >
        {src}
      </ReactMarkdown>
      {withCaret && <span className="vlm-caret" />}
    </div>
  );

  return (
    <div className="group relative" ref={rootRef}>
      {toc && (
        <nav className="vlm-md-toc">
          <button type="button" className="vlm-md-toc-toggle" onClick={() => setTocOpen((o) => !o)}>
            {tt('msg.tocLabel', { count: toc.length })}
          </button>
          {tocOpen && (
            <ol className="vlm-md-toc-list">
              {toc.map((h, i) => (
                <li key={`${i}-${h}`}>
                  <button type="button" className="vlm-md-toc-item" onClick={() => scrollToHeading(i)}>
                    {h}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </nav>
      )}
      {streaming ? (
        <div className="prose-vellum vlm-md-root text-[15px] leading-[1.7] text-text-primary">
          <StreamedBody
            split={streamSplit}
            components={ANSWER_MARKDOWN}
            plugins={REMARK_PLUGINS}
            caret
          />
        </div>
      ) : (
        // ── Settled full view — parse markdown once ─────────────────────
        renderMarkdown(display)
      )}
    </div>
  );
});

