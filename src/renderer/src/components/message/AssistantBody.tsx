import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Brain, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT, pluralKey } from '@/i18n';
import { REMARK_PLUGINS, ANSWER_MARKDOWN, THINKING_MARKDOWN } from './markdown-config';
import { useStreamedMarkdown, StreamedBody } from './streamed-markdown';
import { blockStartLines } from '@/lib/markdown-stream';
import { useChat, type AssistantTurn } from '@/stores/chat';
import { describeToolEvent } from '../ToolCallCard';

/**
 * Assistant body pieces — split out of MessageBubble (slice 2 of the file
 * split): the collapsible ThinkingBlock (+ its 250ms ticker), the streaming
 * AssistantText with smooth reveal / stable-prefix memoization / long-text
 * fold, and the StatusLine working indicator. All streaming-performance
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

  // Auto-scroll the body to the bottom on every new chunk.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !streaming) return;
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [text, open, streaming]);

  return (
    <div className="vlm-tool-event">
      {/* ── Header row — same structure as a tool-event row so thinking,
         tool calls and the assistant text all sit in the same column. ── */}
      <button
        type="button"
        onClick={() => setOpenOverride(!open)}
        aria-label={open ? tt('msg.collapseThinking') : tt('msg.expandThinking')}
        aria-expanded={open}
        className="vlm-tool-event-header"
      >
        <Brain className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span
          className={cn(
            'vlm-tool-event-label',
            streaming && 'vlm-thinking-shimmer'
          )}
        >
          {streaming
            ? <ThinkingTicker startedAt={startedAt ?? Date.now()} />
            : (staticDurationLabel ? tt('msg.thoughtFor', { duration: staticDurationLabel }) : tt('msg.thought'))}
        </span>
        <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} />
      </button>

      {/* ── Body — always mounted, smoothly grows/shrinks ──────────
         CSS-grid trick: animating `grid-template-rows` between 0fr
         and 1fr produces a height transition that doesn't require
         knowing the natural content height ahead of time. The inner
         div clips with `overflow:hidden` so contents don't leak
         while the row is closing. Opacity rides along for a
         softer feel — content fades in just after the row starts
         expanding, fades out just before it collapses. */}
      <div
        className={cn(
          'vlm-cot-collapse',
          open && 'is-open'
        )}
        aria-hidden={!open}
      >
        <div className="overflow-hidden">
          <div
            ref={bodyRef}
            className="vlm-cot-body border-t border-border-faint"
          >
            <div className="vlm-cot-prose">
              {/* While streaming, render raw text — re-parsing the full growing
                 markdown on every thinking-delta is O(n²) and was the main
                 cause of the "Thought for …" stutter. Parse to markdown once,
                 after the stream settles. */}
              {streaming ? (
                <div className="vlm-cot-stream-raw">{text}</div>
              ) : (
                <ReactMarkdown
                  remarkPlugins={REMARK_PLUGINS}
                  components={THINKING_MARKDOWN}
                >
                  {text}
                </ReactMarkdown>
              )}
              {streaming && <span className="vlm-caret" />}
            </div>
          </div>
        </div>
      </div>
    </div>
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
 * Collapse constants — threshold triggers fold; head/tail sizes control
 * how many lines are shown when collapsed.
 */
const COLLAPSE_THRESHOLD = 50; // newline count that triggers fold
const COLLAPSE_HEAD = 20;      // lines shown at top when collapsed
const COLLAPSE_TAIL = 20;      // lines shown at bottom when collapsed

/**
 * Inline styles for the collapse fold UI elements. Using inline styles
 * here because globals.css is owned by the user — the semantic class
 * names (`vlm-assistant-collapse-*`) are applied for external CSS hooks
 * but the baseline appearance is self-contained.
 */
const FOLD_ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '6px 10px',
  margin: '6px 0',
  borderTop: '1px solid var(--border-faint, rgba(255,255,255,0.07))',
  borderBottom: '1px solid var(--border-faint, rgba(255,255,255,0.07))',
  cursor: 'pointer',
  userSelect: 'none' as const,
  borderRadius: '3px',
  background: 'var(--bg-elevated, rgba(255,255,255,0.03))',
};

const FOLD_COUNT_STYLE: React.CSSProperties = {
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-muted, rgba(255,255,255,0.35))',
  letterSpacing: '0.03em',
};

const FOLD_ACTION_STYLE: React.CSSProperties = {
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-tertiary, rgba(255,255,255,0.45))',
  background: 'none',
  border: 'none',
  padding: '0',
  cursor: 'pointer',
  textDecoration: 'underline',
  textDecorationColor: 'var(--border-faint, rgba(255,255,255,0.15))',
  textUnderlineOffset: '2px',
  letterSpacing: '0.03em',
};

const COLLAPSE_TRIGGER_STYLE: React.CSSProperties = {
  display: 'inline-block',
  marginTop: '8px',
  fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
  fontSize: '11px',
  color: 'var(--text-muted, rgba(255,255,255,0.35))',
  background: 'none',
  border: 'none',
  padding: '0',
  cursor: 'pointer',
  textDecoration: 'underline',
  textDecorationColor: 'var(--border-faint, rgba(255,255,255,0.15))',
  textUnderlineOffset: '2px',
  letterSpacing: '0.03em',
};


export function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  // Reveal, cleanup and stable/tail split all live in the shared pipeline —
  // the summary card streams through the same one, so the two cannot drift.
  const streamSplit = useStreamedMarkdown(text, streaming);
  const display = streamSplit.display;

  // ── Collapse state ────────────────────────────────────────────────────
  // `expanded` tracks whether the user has opened the fold. It resets to
  // false whenever a NEW streaming turn begins (streaming flips true→false
  // on the previous turn's end, then the next turn starts fresh).
  // We intentionally do NOT reset on `streaming === true` because the
  // expanded state should survive re-renders during the same stream.
  const [expanded, setExpanded] = useState(false);
  const prevStreamingRef = useRef(streaming);

  // When a new stream begins (streaming goes false→true), reset expanded
  // so the incoming turn starts collapsed once it finishes streaming.
  useEffect(() => {
    if (!prevStreamingRef.current && streaming) {
      setExpanded(false);
    }
    prevStreamingRef.current = streaming;
  }, [streaming]);

  // Determine whether to apply the fold. Only after streaming ends and the
  // text is long enough. Computed lazily so the O(n) split never runs during
  // streaming (display changes every emit then).
  const collapse = useMemo(() => {
    if (streaming) return null;
    const lines = display.split('\n');
    const lineCount = lines.length;
    if (lineCount <= COLLAPSE_THRESHOLD) return { isLong: false as const, lineCount };

    // Cut on BLOCK boundaries, never on raw line counts. A slice landing inside
    // a fence left the head with an unclosed ``` and gave the tail a fragment
    // with no opener — a page of code rendered as prose, and every `**bold**`
    // straddling the cut showed up literally.
    const starts = blockStartLines(display);
    let headEnd = 0;
    for (const s of starts) if (s <= COLLAPSE_HEAD) headEnd = s;
    const tailStart = starts.find((s) => s >= lineCount - COLLAPSE_TAIL) ?? lineCount;

    // No usable boundary — one enormous code block, say. Showing it whole beats
    // showing it broken.
    if (headEnd === 0 || tailStart >= lineCount || tailStart - headEnd < 8) {
      return { isLong: false as const, lineCount };
    }
    return {
      isLong: true as const,
      lineCount,
      middleLineCount: tailStart - headEnd,
      headText: lines.slice(0, headEnd).join('\n'),
      tailText: lines.slice(tailStart).join('\n'),
    };
  }, [display, streaming]);
  const isLong = collapse?.isLong ?? false;
  const middleLineCount = collapse?.isLong ? collapse.middleLineCount : 0;
  const headText = collapse?.isLong ? collapse.headText : '';
  const tailText = collapse?.isLong ? collapse.tailText : '';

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
    const go = (): void => {
      const els = rootRef.current?.querySelectorAll('.vlm-md-h2, .vlm-md-h3');
      els?.[idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    if (isLong && !expanded) {
      setExpanded(true);
      requestAnimationFrame(() => requestAnimationFrame(go));
    } else go();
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
      {isLong && !expanded ? (
        // ── Collapsed view ──────────────────────────────────────────────
        <>
          {renderMarkdown(headText)}
          {/* Fold indicator row */}
          <div
            className="vlm-assistant-collapse-fold"
            style={FOLD_ROW_STYLE}
            role="button"
            tabIndex={0}
            aria-label={tt('msg.showLinesAria', { count: middleLineCount })}
            onClick={() => setExpanded(true)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(true); } }}
          >
            <span className="vlm-assistant-collapse-fold__count" style={FOLD_COUNT_STYLE}>
              &hellip;&nbsp;{tt(pluralKey('msg.linesHidden', middleLineCount), { count: middleLineCount })}
            </span>
            <button
              type="button"
              className="vlm-assistant-collapse-fold__action"
              style={FOLD_ACTION_STYLE}
              onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
              tabIndex={-1}
            >
              {tt('msg.showFull')}
            </button>
          </div>
          {renderMarkdown(tailText)}
        </>
      ) : streaming ? (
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
        <>
          {renderMarkdown(display)}
          {/* Collapse trigger — only after expansion of a long turn */}
          {isLong && expanded && (
            <button
              type="button"
              className="vlm-assistant-collapse-trigger"
              style={COLLAPSE_TRIGGER_STYLE}
              onClick={() => setExpanded(false)}
            >
              {tt('common.collapse')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * What the model is doing, right now, in one line.
 *
 * This used to cycle six decorative words — "Spelunking, Weaving, Pondering" —
 * on a five-second timer, which is motion without information: the word
 * changed on a clock rather than on anything the agent did, so a run that was
 * reading files and a run that was stuck looked identical. Worse, it sat in an
 * `aria-live` region, so a screen reader was read a new invented word every
 * five seconds for the length of the turn.
 *
 * Now it says what is actually happening, derived from live state with no
 * model call: the running tool's own label while a tool is in flight,
 * otherwise the phase of the turn. It falls silent whenever something else on
 * screen is already carrying the wait — a streaming answer, or a thinking
 * block, which shimmers on its own. One live region per turn, one moving
 * thing at a time.
 *
 * The italic serif register is kept: thinking blocks use the same family, so
 * the model's inner voice reads as one voice throughout the timeline.
 */
export function StatusLine({ turn }: { turn: AssistantTurn }) {
  const tt = useT();
  // Only the fields that matter, so a text-delta on another turn cannot
  // re-render this one.
  const label = useChat((s) => {
    // A tool in flight names itself — "Reading agent.ts", "Running npm test".
    for (const id of turn.toolCallIds) {
      const call = s.toolCalls[id];
      if (call && call.status === 'running') return describeToolEvent(call, true);
    }
    return null;
  });

  const phase = ((): string | null => {
    if (label) return label;
    const body = turn.body;
    const last = body.length > 0 ? body[body.length - 1] : undefined;
    // The answer is its own proof of life; two moving things is one too many.
    if (last?.kind === 'text' && last.text.trim()) return null;
    // ThinkingBlock already shimmers its own header.
    if (last?.kind === 'thinking' && !last.endedAt) return null;
    if (!last) return tt('status.starting');
    return tt('status.nextStep');
  })();

  if (!phase) return null;

  return (
    // One atomic status region for the whole turn: a live region per row would
    // have them announcing over each other. aria-atomic so the sentence is read
    // whole rather than as the words that changed.
    <div className="vlm-status-line" role="status" aria-live="polite" aria-atomic="true">
      <span key={phase} className="vlm-status-word">
        {phase}…
      </span>
    </div>
  );
}
