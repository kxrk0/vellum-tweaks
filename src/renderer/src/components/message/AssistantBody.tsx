import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Brain, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { splitMarkdownStable } from '@/lib/markdown-stream';
import { useT, pluralKey } from '@/i18n';
import { REMARK_PLUGINS, ANSWER_MARKDOWN, THINKING_MARKDOWN } from './markdown-config';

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

/**
 * Unescape JSON-style literals (`\n`, `\t`, `\r`, `\"`) that some free-tier
 * models leak into their plain-text output. Rendering "step 1\n2️⃣ step 2"
 * as one line is unreadable; replacing the literal `\n` with a real newline
 * fixes the layout without changing the text's meaning.
 *
 * The rewrite is code-fence-aware so escapes inside ``` … ``` blocks and
 * `inline code` are preserved verbatim — that's where a real `\n` literal
 * can be intentional (regex patterns, language source code, etc.).
 */
function unescapeOutsideCode(text: string): string {
  if (!text || text.indexOf('\\') < 0) return text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    // Triple-backtick code fence — verbatim until closing fence.
    if (text.startsWith('```', i)) {
      const end = text.indexOf('```', i + 3);
      if (end >= 0) {
        out += text.slice(i, end + 3);
        i = end + 3;
        continue;
      }
      out += text.slice(i);
      break;
    }
    // Inline code (` … `) — verbatim until closing tick.
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end >= 0) {
        out += text.slice(i, end + 1);
        i = end + 1;
        continue;
      }
      out += text.slice(i);
      break;
    }
    // Outside code: unescape common literals.
    if (text[i] === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === 'n') { out += '\n'; i += 2; continue; }
      if (next === 't') { out += '\t'; i += 2; continue; }
      if (next === 'r') { i += 2; continue; }
      if (next === '"') { out += '"'; i += 2; continue; }
      if (next === '\\') { out += '\\'; i += 2; continue; }
    }
    out += text[i];
    i++;
  }
  return out;
}

/**
 * stripRawToolXml — defends against models that emit Cline-style raw tool
 * calls (e.g. `compose_changes <arg_key>title</arg_key> <arg_value>…</arg_value>…`)
 * instead of using the canonical Anthropic tool_use blocks. This happens
 * with local models (qwen3-coder, llama, etc.) that lack tool-calling
 * support but were fine-tuned on Cline-style transcripts.
 *
 * Strategy: identify any line carrying `<arg_key>…</arg_key>` markers and
 * replace the contiguous span with a single muted blockquote so the user
 * sees what the model attempted without staring at a wall of unrenderable
 * XML. The optional leading tool name (any identifier ending at the first
 * `<arg_key>`) gets captured for the placeholder text.
 */
function stripRawToolXml(text: string): string {
  if (!text || !text.includes('<arg_key>')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.includes('<arg_key>')) {
      // Walk forward while subsequent lines look like continuation
      // (contain arg_key/arg_value/closing markers OR are XML fragments).
      let j = i;
      while (j < lines.length) {
        const cur = lines[j]!;
        if (
          cur.includes('<arg_key>') ||
          cur.includes('</arg_value>') ||
          cur.includes('<arg_value>') ||
          /^[\s<>/]+$/.test(cur) ||
          /^[\s]*<\/?[a-zA-Z]/.test(cur)
        ) {
          j++;
          continue;
        }
        break;
      }
      // Best-effort tool name: word(s) before the first <arg_key> on the
      // opening line.
      const head = line.slice(0, line.indexOf('<arg_key>')).trim();
      const toolName = head.match(/([a-z_][a-z0-9_]*)\s*$/i)?.[1] ?? 'tool';
      out.push(
        `> ⚠ Model emitted a raw \`${toolName}\` tool call instead of using the API's tool_use channel — this provider/model likely does not support tool calling. Switch to a tool-capable model (Claude / GPT / Gemini) to actually run it.`,
      );
      i = j;
      continue;
    }
    out.push(line);
    i++;
  }
  return out.join('\n');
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
 * Smooth char-by-char reveal for streaming assistant text. Models on free
 * tiers (and rate-limited routers) often dump 30–80 chars per chunk and then
 * pause for a few hundred ms — that "kasa kasa" effect users complained
 * about. We decouple the on-screen text from the actual buffer:
 *
 *   - `targetRef` always tracks the latest received text (cheap, no render).
 *   - A single rAF loop runs while `streaming` and advances a "revealed"
 *     length counter at a smooth rate (~220 chars/s baseline). When chunks
 *     arrive, the loop catches up; when the stream pauses, the loop keeps
 *     painting characters until the buffer is exhausted.
 *   - When streaming ends, we snap to the full text immediately so copy/
 *     paste and search don't race the animation.
 *
 * The reveal speed scales with backlog so a 2000-char dump still finishes
 * in ~1s; nothing ever feels frozen.
 */
function useSmoothReveal(text: string, streaming: boolean): string {
  const [revealed, setRevealed] = useState(text);
  const targetRef = useRef(text);
  const revealedLenRef = useRef(text.length);

  // Keep target in sync with the latest text. If stream ended or text shrank
  // (re-render with new turn), snap to the full value.
  useEffect(() => {
    targetRef.current = text;
    if (!streaming || text.length < revealedLenRef.current) {
      revealedLenRef.current = text.length;
      setRevealed(text);
    }
  }, [text, streaming]);

  // Single rAF loop, mounted while streaming. Advances revealed length and
  // updates state once per frame.
  useEffect(() => {
    if (!streaming) return;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = performance.now();
    // Commit `revealed` (which re-parses the whole markdown tree + re-highlights
    // every code block) at most every EMIT_MS, not every frame. The reveal
    // length still advances per frame for smooth pacing; only the React commit
    // is throttled, cutting the streaming re-parse rate ~2.5x.
    const EMIT_MS = 40;
    let lastEmit = 0;

    // Chromium serves no animation frames to a hidden or fully occluded window.
    // On rAF alone the reveal froze for the whole turn behind a fullscreen app,
    // and then the effect above dumped the entire answer at once the moment
    // `streaming` went false — which is exactly what "the model answers all at
    // once" looks like. A timer races each frame; `tick` is dt-driven, so
    // whichever wins produces the same pacing.
    const schedule = (): void => {
      raf = requestAnimationFrame(tick);
      timer = setTimeout(() => tick(performance.now()), 60);
    };

    const tick = (now: number): void => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
      raf = 0;
      timer = undefined;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      const remaining = target.length - revealedLenRef.current;

      if (remaining > 0) {
        const baseRate = 220; // chars/sec — comfortable reading pace
        let advance = Math.max(1, Math.ceil(baseRate * dt));
        // Catch up if we're well behind so a big dump finishes in ~1s.
        if (remaining > 300) advance = Math.max(advance, Math.ceil(remaining / 60));
        const nextLen = Math.min(target.length, revealedLenRef.current + advance);
        revealedLenRef.current = nextLen;
        const reachedEnd = nextLen === target.length;
        if (reachedEnd || now - lastEmit >= EMIT_MS) {
          lastEmit = now;
          setRevealed(target.slice(0, nextLen));
        }
      }
      schedule();
    };

    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [streaming]);

  return revealed;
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

/**
 * Memoized markdown block — renders the STABLE prefix of a streaming turn.
 * The prefix string only changes when a new block completes (every few
 * seconds), so memo() skips the ReactMarkdown re-parse on the ~25Hz emit
 * ticks entirely; only the small streaming tail re-parses per emit. Turns
 * the per-turn parse cost from O(n²) to O(n).
 */
const StableMarkdown = memo(function StableMarkdown({ src }: { src: string }) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
      {src}
    </ReactMarkdown>
  );
});

export function AssistantText({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  const revealed = useSmoothReveal(text, streaming);
  // Transform (unescape + strip raw tool-xml) on every revealed slice, streaming
  // included, so the streamed text renders as real markdown live — bold / inline
  // code / lists / fences settle the moment their markers arrive (Codex/ChatGPT
  // behaviour). The App.tsx coalescer caps emits at ~60Hz and the scan is a
  // single linear pass, so the per-frame cost stays bounded.
  const display = useMemo(
    () => stripRawToolXml(unescapeOutsideCode(revealed)),
    [revealed]
  );

  // Stable-prefix/tail split for the streaming view. `stable` only changes
  // when a block completes, so StableMarkdown's memo holds between emits.
  const streamSplit = useMemo(
    () => (streaming ? splitMarkdownStable(display) : { stable: '', tail: display }),
    [display, streaming]
  );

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
    return {
      isLong: true as const,
      lineCount,
      middleLineCount: lineCount - COLLAPSE_HEAD - COLLAPSE_TAIL,
      headText: lines.slice(0, COLLAPSE_HEAD).join('\n'),
      tailText: lines.slice(lineCount - COLLAPSE_TAIL).join('\n'),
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
        // ── Streaming view — completed blocks render through the memoized
        // StableMarkdown (no re-parse per emit); only the tail block
        // re-parses live so its markers still settle as they arrive.
        <div className="prose-vellum vlm-md-root text-[15px] leading-[1.7] text-text-primary">
          {streamSplit.stable && <StableMarkdown src={streamSplit.stable} />}
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
            {streamSplit.tail}
          </ReactMarkdown>
          <span className="vlm-caret" />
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

/** How long each status word holds before the next one takes over. */
const STATUS_WORD_MS = 2800;

/**
 * What the model is doing while nothing is on screen.
 *
 * Replaces three pulsing dots, which said only "something is happening" and
 * were easy to miss. A word that changes every few seconds says the same
 * thing louder and, more usefully, proves the wait is still moving — a frozen
 * indicator and a slow one look identical when both are static.
 *
 * The italic serif is deliberate: thinking blocks use the same family, so the
 * model's inner voice reads as one register throughout the timeline.
 */
export function StatusLine() {
  const tt = useT();
  const words = useMemo(
    () =>
      tt('status.words')
        .split(',')
        .map((w) => w.trim())
        .filter(Boolean),
    [tt]
  );
  // Start somewhere different each turn so consecutive waits don't open on the
  // same word and read as a stuck screen.
  const [index, setIndex] = useState(() => Math.floor(Math.random() * 6));

  useEffect(() => {
    if (words.length < 2) return;
    const id = setInterval(() => setIndex((n) => n + 1), STATUS_WORD_MS);
    return () => clearInterval(id);
  }, [words.length]);

  if (words.length === 0) return null;
  const word = words[index % words.length]!;

  return (
    <div className="vlm-status-line" role="status" aria-live="polite">
      <span key={index} className="vlm-status-word">
        {word}…
      </span>
    </div>
  );
}
