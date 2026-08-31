import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Brain, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/i18n';
import { REMARK_PLUGINS, ANSWER_MARKDOWN, THINKING_MARKDOWN } from './markdown-config';
import { useStreamedMarkdown, StreamedBody } from './streamed-markdown';
import { useChat, type AssistantTurn } from '@/stores/chat';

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




export function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  // Reveal, cleanup and stable/tail split all live in the shared pipeline —
  // the summary card streams through the same one, so the two cannot drift.
  const streamSplit = useStreamedMarkdown(text, streaming);
  const display = streamSplit.display;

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
/** Tools whose completion means the workspace changed. */
const PHASE_WRITE_TOOLS = new Set(['write_to_file', 'replace_in_file']);

/** Past here a run is long enough that "how far in" is worth saying — a wait
 *  that looks identical at step 3 and step 30 is the thing that reads as
 *  frozen. */
const LONG_RUN_STEPS = 8;

/** Last segment of a path, for a line that has one row of space. */
function tailOf(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/**
 * What the turn is doing between steps, or null when something else on screen
 * is already carrying the wait.
 *
 * Every branch is derived from state that actually happened — the last call's
 * name, whether it failed, what it wrote, how many steps have run. None of it
 * is decoration. The line this replaced cycled six invented words on a timer,
 * and the correction for that is not a longer list of invented words: it is
 * saying the one true thing available at that moment. Where nothing
 * distinguishes the moment, the generic phrase is the honest answer.
 *
 * Exported because the activity header renders it: one slot, in one place, for
 * every state a run passes through.
 */
export function useTurnPhase(turn: AssistantTurn): string | null {
  const tt = useT();
  // Subscribe to the MAP, derive outside the selector. Returning a fresh
  // object from a zustand selector hands useSyncExternalStore a new snapshot
  // on every render, and it re-renders forever — the component's own test hit
  // "Maximum update depth exceeded" on the first assertion.
  const toolCalls = useChat((s) => s.toolCalls);
  const state = useMemo(() => {
    let running = false;
    // The last call that finished IS the reason for this pause, so it is the
    // only one worth describing.
    let lastDone: { name: string; isError?: boolean; path?: string } | null = null;
    for (const id of turn.toolCallIds) {
      const call = toolCalls[id];
      if (!call) continue;
      if (call.status === 'running' || call.status === 'pending') running = true;
      else {
        const p = call.finalInput?.['path'];
        lastDone = {
          name: call.name,
          ...(call.isError ? { isError: true } : {}),
          ...(typeof p === 'string' && p ? { path: p } : {}),
        };
      }
    }
    return { running, lastDone, steps: turn.toolCallIds.length };
  }, [toolCalls, turn.toolCallIds]);

  // A running tool names itself in that same slot — the group knows which one.
  if (state.running) return null;
  const body = turn.body;
  const last = body.length > 0 ? body[body.length - 1] : undefined;
  // The answer is its own proof of life; two moving things is one too many.
  if (last?.kind === 'text' && last.text.trim()) return null;
  // ThinkingBlock already shimmers its own header.
  if (last?.kind === 'thinking' && !last.endedAt) return null;
  if (!last) return tt('status.starting');

  const done = state.lastDone;
  // A failure is the most useful thing that can be said here: the pause has a
  // cause, and it is the one the reader would otherwise have to expand rows to
  // find.
  if (done?.isError) return tt('status.recovering', { tool: done.name });
  if (done && PHASE_WRITE_TOOLS.has(done.name) && done.path) {
    return tt('status.afterWrite', { target: tailOf(done.path) });
  }
  if (state.steps >= LONG_RUN_STEPS) {
    return tt('status.nextStepDeep', { count: state.steps });
  }
  return tt('status.nextStep');
}

/**
 * The phase on its own line — used only when a turn has no activity group to
 * host it (the very start of a turn, or a run made only of writes).
 */
export function StatusLine({ turn }: { turn: AssistantTurn }) {
  const phase = useTurnPhase(turn);
  if (!phase) return null;

  return (
    // One atomic status region: a live region per row would have them
    // announcing over each other. aria-atomic so the sentence is read whole
    // rather than as the words that changed.
    <div className="vlm-status-line" role="status" aria-live="polite" aria-atomic="true">
      <span key={phase} className="vlm-status-word">
        {phase}…
      </span>
    </div>
  );
}
