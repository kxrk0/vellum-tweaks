import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useChat } from '@/stores/chat';
import { UserMessage, AssistantMessage } from './MessageBubble';
import { EmptyState } from './EmptyState';
import { ConversationStatusBar } from './chat/ConversationStatusBar';
import { PinnedSummary } from './chat/PinnedSummary';
import { useScope } from '@/stores/scope';
import { useChatSessions } from '@/stores/chat-sessions';
import { X as XIcon, Archive, Loader2, ArrowDown } from 'lucide-react';
import { ErrorBoundary } from './error/ErrorBoundary';
import { UserChip } from './chat/TurnHeaderChip';
import { computeStickyOnScroll } from './chat/auto-scroll';
import type { CompactProgress, CompactResult } from '@shared/types';
import { t } from '@/i18n';

/**
 * Scrollable chat surface — virtualised with @tanstack/react-virtual.
 *
 * Layout: a vertical timeline rail anchors the left margin (8px wide),
 * each turn rendering its dot inside its own virtual item. Auto-scroll pins
 * to bottom unless the user scrolls up — then we suspend until they return.
 *
 * Height strategy: measureElement (dynamic). Every item mounts with an
 * estimate of 120px so the initial scroll-height is reasonable; the
 * virtualizer then re-measures each item via a ResizeObserver callback so
 * actual heights are always tracked. This handles short user messages and
 * multi-kilobyte streaming assistant turns equally.
 *
 * Sticky-bottom: stickyRef stays true when the user is within 100px of the
 * bottom. On turns change we queue a rAF (same throttle as before) that
 * calls virtualizer.scrollToIndex(last) — the virtualizer's own API so it
 * accounts for the virtual offset correctly.
 */
export function ChatTimeline() {
  const turns = useChat((s) => s.turns);
  const currentMode = useChat((s) => s.mode);
  const streaming = useChat((s) => {
    const last = s.turns[s.turns.length - 1];
    return last?.kind === 'assistant' && last.turn.streaming;
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  // stickyRef.current === true means "auto-scroll should follow new content".
  // Released only by an active upward user scroll; re-engaged when the user
  // returns near the bottom OR sends a fresh message.
  const stickyRef = useRef(true);
  // userPinned mirrors !stickyRef as React state so the "Jump to latest" pill
  // can render reactively without forcing layout-effect scroll to re-run.
  const [userPinned, setUserPinned] = useState(false);
  // Transient highlight for jump-to-turn navigation. Set to the turn index
  // when a vlm:jump-to-turn event fires; cleared after 1500ms.
  const [highlightedTurnIndex, setHighlightedTurnIndex] = useState<number | null>(null);
  // Track the previous turn count so we can detect a brand-new user turn
  // (the user just sent something) and force-scroll regardless of where
  // they had been reading.
  const prevTurnCountRef = useRef(turns.length);

  // Jump to latest — smooth-scrolls to bottom and re-engages auto-scroll.
  const jumpToLatest = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickyRef.current = true;
    setUserPinned(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, []);

  // Pre-compute O(n) per-turn metadata in one pass. Avoids O(n²) per-row
  // slicing and prevents every bubble from subscribing to the full turns array.
  //
  // Streaming hot path: during a single assistant turn's text-deltas, only
  // turns[last] mutates. A fresh useMemo over [turns] would recompute the
  // full O(N) walk on every delta. We cache the prior arrays in a ref and
  // reuse them when the turn count + the kind-sequence is unchanged — only
  // the trailing entries need a quick refresh (which doesn't even change
  // the index/lastText values since those care about user-turn presence,
  // not assistant text content). The walk only runs when a new turn is
  // appended (or the user edits a past turn).
  const cacheRef = useRef<{
    turnsLen: number;
    lastUserTurnAt: number;
    userTurnIndexAt: number[];
    lastUserTextAt: (string | null)[];
  } | null>(null);

  const { userTurnIndexAt, lastUserTextAt } = useMemo<{
    userTurnIndexAt: number[];
    lastUserTextAt: (string | null)[];
  }>(() => {
    // Find the last user turn index in O(n) once. Cheap; let us decide if
    // the cache is still valid without walking the entire array.
    let lastUserTurnAt = -1;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i]?.kind === 'user') {
        lastUserTurnAt = i;
        break;
      }
    }
    const cache = cacheRef.current;
    if (
      cache !== null &&
      cache.turnsLen === turns.length &&
      cache.lastUserTurnAt === lastUserTurnAt
    ) {
      // Same length AND the last user turn hasn't moved → indices and
      // last-user-text mappings are still valid. Skip the full walk.
      return {
        userTurnIndexAt: cache.userTurnIndexAt,
        lastUserTextAt: cache.lastUserTextAt,
      };
    }
    const userIndex = new Array<number>(turns.length);
    const lastText = new Array<string | null>(turns.length);
    let userCount = -1;
    let lastUser: string | null = null;
    for (let i = 0; i < turns.length; i++) {
      const tn = turns[i]!;
      if (tn.kind === 'user') {
        userCount++;
        lastUser = tn.turn.text;
      }
      userIndex[i] = userCount;
      lastText[i] = lastUser;
    }
    cacheRef.current = {
      turnsLen: turns.length,
      lastUserTurnAt,
      userTurnIndexAt: userIndex,
      lastUserTextAt: lastText,
    };
    return { userTurnIndexAt: userIndex, lastUserTextAt: lastText };
  }, [turns]);

  const virtualizer = useVirtualizer({
    count: turns.length,
    getScrollElement: () => scrollRef.current,
    // Per-turn estimate is tighter than a single fixed number:
    //   user turn  → 60px (one or two lines, no tool cards / thinking)
    //   assistant  → 200px (text + likely 1-2 tool cards / thinking block)
    // measureElement still corrects to actual height immediately, but a
    // closer first estimate reduces the post-mount layout jump and shrinks
    // the false-positive surface for the stickyRef gesture detector.
    estimateSize: (index) => {
      const turn = turns[index];
      if (!turn) return 120;
      return turn.kind === 'user' ? 60 : 200;
    },
    // measureElement is the dynamic-height idiomatic pattern: each item's
    // wrapper div carries ref={virtualizer.measureElement}; a ResizeObserver
    // in the virtualizer fires whenever content changes (streaming growth).
    measureElement:
      typeof window !== 'undefined'
        ? (el) => el.getBoundingClientRect().height
        : undefined,
    // 8 overscan — covers a typical scroll-wheel gesture (~2 turns) plus a
    // safety margin so newly-streamed assistant turns don't pop in below the
    // viewport during fast scroll. 4 was the prior value and routinely flashed
    // empty space on big monitors.
    overscan: 8,
  });

  // Track scroll position to decide whether to keep auto-scrolling. The hard
  // case is distinguishing a real user scroll-up from the browser clamping
  // scrollTop *down* because the virtualizer corrected an over-estimated turn
  // height — the latter is not a user gesture and must NOT release the pin
  // (that's the "auto-scroll randomly stops" bug). See computeStickyOnScroll.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let lastTop = el.scrollTop;
    const onScroll = () => {
      const currentTop = el.scrollTop;
      const distance = el.scrollHeight - currentTop - el.clientHeight;
      const nextSticky = computeStickyOnScroll(stickyRef.current, {
        currentTop,
        lastTop,
        distance,
      });
      if (nextSticky !== stickyRef.current) {
        stickyRef.current = nextSticky;
        setUserPinned(!nextSticky);
      }
      lastTop = currentTop;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // Handle vlm:jump-to-turn events dispatched by ConversationSearchOverlay.
  // Scrolls the virtualizer to the requested turn index and briefly highlights
  // the row. userPinned is intentionally left as-is — the jump is a user
  // action, so we don't forcibly re-engage auto-scroll.
  useEffect(() => {
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    function onJumpToTurn(e: Event): void {
      const { turnIndex } = (e as CustomEvent<{ turnIndex: number }>).detail;
      if (typeof turnIndex !== 'number') return;
      virtualizer.scrollToIndex(turnIndex, { align: 'center', behavior: 'smooth' });
      if (clearTimer !== null) clearTimeout(clearTimer);
      setHighlightedTurnIndex(turnIndex);
      clearTimer = setTimeout(() => setHighlightedTurnIndex(null), 1500);
    }
    window.addEventListener('vlm:jump-to-turn', onJumpToTurn);
    return () => {
      window.removeEventListener('vlm:jump-to-turn', onJumpToTurn);
      if (clearTimer !== null) clearTimeout(clearTimer);
    };
  }, [virtualizer]);

  // j/k vim-style keyboard nav between turns. Active only when the user
  // isn't typing in an input — would interfere with the chat textarea,
  // settings search, dialog content, etc.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key !== 'j' && e.key !== 'k') return;
      const target = e.target;
      if (target instanceof HTMLElement) {
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
        if (target.isContentEditable) return;
        if (target.closest('.monaco-editor')) return;
      }
      if (turns.length === 0) return;
      e.preventDefault();
      setHighlightedTurnIndex((prev) => {
        const start = prev ?? turns.length - 1;
        const delta = e.key === 'j' ? 1 : -1;
        const next = Math.max(0, Math.min(turns.length - 1, start + delta));
        virtualizer.scrollToIndex(next, { align: 'center', behavior: 'smooth' });
        return next;
      });
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [turns.length, virtualizer]);

  // Force-stick + jump to bottom on every fresh user turn. Even if the
  // user had scrolled up earlier, sending a new message brings them back
  // to the live edge — that's the universal "send → I want to see the
  // reply" expectation.
  useEffect(() => {
    const prev = prevTurnCountRef.current;
    prevTurnCountRef.current = turns.length;
    if (turns.length <= prev) return;
    const newest = turns[turns.length - 1];
    if (!newest || newest.kind !== 'user') return;
    stickyRef.current = true;
    setUserPinned(false);
    const el = scrollRef.current;
    if (!el) return;
    // Wait one frame so the virtualizer's outer track has its new height.
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [turns]);

  // Streaming auto-scroll. Gated on `[turns]` — every text-delta /
  // tool-call expansion / new turn produces a fresh turns reference,
  // which is exactly when re-pinning is needed. Without this gate the
  // effect ran on EVERY render including the virtualizer's own
  // scroll-driven re-renders, forcing scrollHeight read + scrollTop
  // write on every scroll tick (= scroll jank).
  useLayoutEffect(() => {
    if (!stickyRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  if (turns.length === 0) {
    return (
      <div className="relative flex flex-1 flex-col overflow-hidden vlm-chat-surface" data-mode={currentMode}>
        <ConversationStatusBar />
        <PinnedSummary />
        <EmptyState />
      </div>
    );
  }

  const totalHeight = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden vlm-chat-surface" data-mode={currentMode}>
      {/* Sticky status bar — always above the scroll area */}
      <ConversationStatusBar />
      <PinnedSummary />
      <ScopeChip />
      <CompactionEventChip />

      <div
        ref={scrollRef}
        className="relative flex-1 overflow-y-auto"
        style={{ contain: 'layout paint' }}
      >
        {/*
          Outer track: fixed height equal to total virtual list height so the
          scrollbar reflects the real content size. The inner div is translated
          to the offset of the first rendered item.

          The rail line spans the full outer container height — identical visual
          result to the original, because the outer div always has the correct
          full-document height. The rail lives outside the translated inner div
          so its coordinate space matches the outer wrapper.
        */}
        <div
          ref={innerRef}
          className="relative mx-auto w-full max-w-[760px] px-4 pt-4 pb-10"
          style={{ height: `${totalHeight}px` }}
        >
          {/* Vertical rail line — full virtual height, same gradient as before */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-[18px] top-6 bottom-12 w-px"
            style={{
              background:
                'linear-gradient(180deg, var(--border-strong) 0%, var(--border-faint) 80%, transparent 100%)'
            }}
          />

          {/* Virtualised items: translated to the offset of the first visible item */}
          <div
            className="absolute top-0 left-0 w-full px-4 pt-4 pb-10"
            style={{
              transform: `translateY(${virtualItems[0]?.start ?? 0}px)`
            }}
          >
            <div className="flex flex-col pl-8">
              {virtualItems.map((vItem) => {
                const tn = turns[vItem.index]!;
                const isLatest = vItem.index === turns.length - 1;
                return (
                  <div
                    key={tn.turn.id}
                    // measureElement ref — ResizeObserver drives height tracking
                    ref={virtualizer.measureElement}
                    data-index={vItem.index}
                    className={
                      'relative pb-3' +
                      (highlightedTurnIndex === vItem.index ? ' vlm-turn-row--highlight' : '')
                    }
                  >
                    {/* Codex doesn't print the model name above each
                        assistant message — the picker pill in the input
                        already shows it, repeating it inline only adds
                        noise. We still print a tiny user-side timestamp
                        chip so the conversation has a rhythm anchor. */}
                    {tn.kind === 'user' && (
                      <div className="mb-1 flex" aria-hidden>
                        <div className="ml-auto">
                          <UserChip ts={tn.turn.ts} isLatest={isLatest} />
                        </div>
                      </div>
                    )}
                    {/* Per-turn ErrorBoundary — a single corrupt turn
                        (bad markdown that crashes ReactMarkdown, a broken
                        tool call payload, etc.) can't take down the whole
                        timeline. Fallback is a small red strip so the user
                        can still scroll past. */}
                    <ErrorBoundary fallback={MessageCrashFallback}>
                      {tn.kind === 'user' ? (
                        <UserMessage
                          turn={tn.turn}
                          turnIndex={userTurnIndexAt[vItem.index] ?? -1}
                        />
                      ) : (
                        <AssistantMessage
                          turn={tn.turn}
                          turnIndex={vItem.index}
                          lastUserText={lastUserTextAt[vItem.index] ?? null}
                        />
                      )}
                    </ErrorBoundary>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Jump-to-latest pill — floats at the bottom-right of the timeline
          whenever the user has scrolled up. During active streaming the
          label conveys urgency ("new" badge); otherwise it just nudges
          them back to the bottom of the conversation. */}
      {userPinned && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="vlm-jump-pill"
          aria-label={streaming ? t('timeline.jumpLatestAria') : t('timeline.scrollBottom')}
        >
          <ArrowDown size={13} strokeWidth={2} aria-hidden />
          {streaming ? t('timeline.jumpLatest') : t('timeline.bottom')}
          {streaming && (
            <span
              aria-hidden
              className="ml-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full"
              style={{ background: 'var(--text-primary)' }}
            />
          )}
        </button>
      )}
    </div>
  );
}

/**
 * Per-message ErrorBoundary fallback — small red strip with a retry
 * link. Stays inline so the timeline doesn't jump on crash.
 */
function MessageCrashFallback({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div
      className="rounded border px-3 py-2 text-[11px]"
      style={{
        background: 'color-mix(in srgb, var(--danger) 7%, transparent)',
        borderColor: 'color-mix(in srgb, var(--danger) 32%, transparent)',
        color: 'var(--text-secondary)',
      }}
    >
      <div style={{ color: 'var(--danger)' }}>
        Message failed to render: {error.message.slice(0, 200)}
      </div>
      <button
        type="button"
        onClick={reset}
        className="mt-1 underline hover:text-[var(--text-primary)]"
      >
        Try again
      </button>
    </div>
  );
}

/**
 * Visible reminder of the per-chat scope sticky (set via /scope <text>).
 * Hidden when no scope is set; clicking the × clears it. Sits right below
 * the conversation status bar, on a single line, in muted text — meant
 * to be glanceable, not to compete with the chat content.
 */
function ScopeChip() {
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const scope = useScope((s) => (activeChatId ? s.scopes[activeChatId] ?? '' : ''));
  const clear = useScope((s) => s.clear);
  if (!scope) return null;
  return (
    <div
      className="flex items-center gap-2 px-3 py-1 text-[11px] animate-rise"
      style={{
        color: 'var(--text-muted)',
        background: 'var(--bg-elevated)',
        borderBottom: '1px solid var(--border-faint)',
      }}
    >
      <span
        aria-hidden
        className="shrink-0 rounded-full"
        style={{
          width: 6,
          height: 6,
          background: 'var(--text-tertiary)',
          boxShadow: '0 0 0 2px var(--bg-elevated)',
        }}
      />
      <span className="vlm-mono-caps shrink-0" style={{ color: 'var(--text-tertiary)' }}>
        scope
      </span>
      <button
        type="button"
        onClick={() => {
          // Re-open the scope in the input prefixed with /scope so the
          // user can edit it without losing context.
          window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
            detail: { text: `/scope ${scope}` },
          }));
        }}
        className="min-w-0 flex-1 truncate text-left hover:text-[var(--text-primary)] transition-colors"
        style={{ fontFamily: "'Newsreader Variable', Georgia, serif", fontStyle: 'italic' }}
        title={t('timeline.editScope')}
      >
        {scope}
      </button>
      <button
        type="button"
        onClick={() => activeChatId && clear(activeChatId)}
        className="shrink-0 grid h-4 w-4 place-items-center rounded hover:bg-[var(--bg-overlay)]"
        aria-label={t('timeline.clearScope')}
        title={t('timeline.clearScopeTitle')}
      >
        <XIcon size={11} />
      </button>
    </div>
  );
}

/**
 * CompactionEventChip — inline notice for the compactor lifecycle. While
 * compaction runs we render a spinner row with the current stage; when
 * the run finishes we swap to the result line (before→after, % freed,
 * preserved turns, duration) and auto-dismiss after 15 s. Matches
 * feedback_inline_status_ui: live status surfaces inline, not as a
 * floating toast. Click × dismisses early.
 */
function CompactionEventChip() {
  const [event, setEvent] = useState<CompactResult | null>(null);
  const [progress, setProgress] = useState<CompactProgress | null>(null);

  useEffect(() => {
    const api = window.api?.context;
    if (!api) return;
    const unsubProgress = api.onCompactProgress((p) => {
      // 'done' is the terminal progress event; onCompactDone fires alongside
      // it with the full result — drop the in-flight progress now so the
      // result line takes over instead of leaving both stacked.
      if (p.stage === 'done') {
        setProgress(null);
      } else {
        setProgress(p);
      }
    });
    const unsubDone = api.onCompactDone((r) => {
      setProgress(null);
      setEvent(r);
    });
    return () => {
      unsubProgress();
      unsubDone();
    };
  }, []);

  useEffect(() => {
    if (event === null) return;
    const timer = setTimeout(() => setEvent(null), 15_000);
    return () => clearTimeout(timer);
  }, [event]);

  // In-flight progress wins over a stale completed event from a prior run.
  if (progress !== null) {
    const stageLabel = progress.label || progress.stage;
    const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
    return (
      <div
        className="flex items-center gap-2 px-3 py-1 text-[11px] animate-rise"
        style={{
          color: 'var(--text-muted)',
          background: 'var(--bg-elevated)',
          borderBottom: '1px solid var(--border-faint)',
        }}
        role="status"
        aria-live="polite"
      >
        <Loader2
          size={11}
          aria-hidden
          className="animate-spin"
          style={{ color: 'var(--text-tertiary)' }}
        />
        <span className="vlm-mono-caps shrink-0" style={{ color: 'var(--text-tertiary)' }}>
          {t('timeline.compacting')}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono tabular-nums"
          style={{ color: 'var(--text-secondary)' }}
        >
          {stageLabel}
          <span style={{ color: 'var(--text-muted)' }}> · {pct}%</span>
        </span>
      </div>
    );
  }

  if (event === null) return null;

  const before = event.beforeTokens;
  const after = event.afterTokens;
  const freed = Math.max(0, before - after);
  const pct = before > 0 ? Math.round((freed / before) * 100) : 0;
  const fmtTokens = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return `${n}`;
  };
  const durationStr =
    event.durationMs < 1000
      ? `${event.durationMs}ms`
      : `${(event.durationMs / 1000).toFixed(1)}s`;

  return (
    <div
      className="flex items-center gap-2 px-3 py-1 text-[11px] animate-rise"
      style={{
        color: 'var(--text-muted)',
        background: 'var(--bg-elevated)',
        borderBottom: '1px solid var(--border-faint)',
      }}
      role="status"
      aria-live="polite"
    >
      <Archive size={11} aria-hidden style={{ color: 'var(--text-tertiary)' }} />
      <span className="vlm-mono-caps shrink-0" style={{ color: 'var(--text-tertiary)' }}>
        {t('timeline.compacted')}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
        {fmtTokens(before)} → {fmtTokens(after)} tok
        {pct > 0 && (
          <span style={{ color: 'var(--text-muted)' }}> · −{pct}%</span>
        )}
        <span style={{ color: 'var(--text-muted)' }}> · {t('timeline.turnsKept', { count: event.preservedTurns })} · {durationStr}</span>
      </span>
      <button
        type="button"
        onClick={() => setEvent(null)}
        className="shrink-0 grid h-4 w-4 place-items-center rounded hover:bg-[var(--bg-overlay)]"
        aria-label={t('timeline.dismissCompaction')}
        title={t('chat.resumeDismiss')}
      >
        <XIcon size={11} />
      </button>
    </div>
  );
}
