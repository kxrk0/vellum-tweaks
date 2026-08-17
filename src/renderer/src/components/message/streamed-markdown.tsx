import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import type { PluggableList } from 'unified';
import { splitMarkdownStable } from '@/lib/markdown-stream';

/**
 * The one streaming-text pipeline.
 *
 * Every place that paints model text as it arrives goes through here: the
 * assistant's narration and the turn's final summary alike. They used to be
 * two separate paths — narration had the smooth reveal, the stable/tail
 * memoization and the escape cleanup, while the summary card fed raw chunks
 * straight to ReactMarkdown. The result was that the answer people actually
 * read was the one that lurched, arrived in slabs, and showed a literal
 * `<br>` the other path would have cleaned up. One pipeline, one behaviour.
 */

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
 * Memoized markdown block — renders the STABLE prefix of a streaming turn.
 * The prefix string only changes when a new block completes (every few
 * seconds), so memo() skips the ReactMarkdown re-parse on the ~25Hz emit
 * ticks entirely; only the small streaming tail re-parses per emit. Turns
 * the per-turn parse cost from O(n²) to O(n).
 */
const StableMarkdown = memo(function StableMarkdown({
  src,
  components,
  plugins,
}: {
  src: string;
  components: Components;
  plugins: PluggableList;
}) {
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components}>
      {src}
    </ReactMarkdown>
  );
});


export interface StreamedMarkdown {
  /** Cleaned text revealed so far — what a copy action should take. */
  display: string;
  /** Completed markdown blocks; stable between emits so the memo holds. */
  stable: string;
  /** The block still being written. */
  tail: string;
}

/**
 * Reveal, clean and split model text for rendering.
 *
 * The transforms run on every revealed slice, streaming included, so markdown
 * settles as its markers arrive rather than snapping into place at the end.
 * Both are single linear passes and the emit rate is capped upstream, so the
 * per-frame cost stays bounded.
 */
export function useStreamedMarkdown(text: string, streaming: boolean): StreamedMarkdown {
  const revealed = useSmoothReveal(text, streaming);
  const display = useMemo(
    () => stripRawToolXml(unescapeOutsideCode(revealed)),
    [revealed]
  );
  const split = useMemo(
    () => (streaming ? splitMarkdownStable(display) : { stable: '', tail: display }),
    [display, streaming]
  );
  return { display, stable: split.stable, tail: split.tail };
}

/**
 * Render a split produced by useStreamedMarkdown.
 *
 * `components` must be a stable module-level object — a fresh one each render
 * would defeat StableMarkdown's memo and re-parse the whole prefix per emit,
 * which is the cost this split exists to avoid.
 */
export function StreamedBody({
  split,
  components,
  plugins,
  caret,
}: {
  split: StreamedMarkdown;
  components: Components;
  plugins: PluggableList;
  /** Show the streaming caret after the tail. */
  caret: boolean;
}) {
  return (
    <>
      {split.stable && (
        <StableMarkdown src={split.stable} components={components} plugins={plugins} />
      )}
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {split.tail}
      </ReactMarkdown>
      {caret && <span className="vlm-caret" />}
    </>
  );
}
