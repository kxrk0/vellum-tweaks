import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useChat } from '@/stores/chat';
import { UserMessage, AssistantMessage } from './MessageBubble';
import { useScope } from '@/stores/scope';
import { useChatSessions } from '@/stores/chat-sessions';
import { X as XIcon, ArrowDown } from 'lucide-react';
import { ErrorBoundary } from './error/ErrorBoundary';
import { computeStickyOnScroll, disclosureControlIn } from './chat/auto-scroll';
import { estimateTurnHeight } from './chat/turn-height';
import { t } from '@/i18n';

/**
 * Scrollable chat surface — virtualised with @tanstack/react-virtual.
 *
 * Layout: a vertical timeline rail anchors the left margin (8px wide),
 * each turn rendering its dot inside its own virtual item. Auto-scroll pins
 * to bottom unless the user scrolls up — then we suspend until they return.
 *
 * Height strategy: measureElement (dynamic), over three sources in order of
 * how much they know — the height this turn was last measured at
 * (measuredHeights, below), else an estimate read off what the turn CONTAINS
 * (chat/turn-height.ts), and the ResizeObserver correcting both to the truth
 * once the row exists. The gap between guess and truth is not free: it is
 * applied to the list under whatever scroll the reader is in the middle of,
 * and a flat per-kind constant made that gap thousands of pixels wide.
 *
 * Sticky-bottom: stickyRef stays true when the user is within 100px of the
 * bottom. On turns change we queue a rAF (same throttle as before) that
 * calls virtualizer.scrollToIndex(last) — the virtualizer's own API so it
 * accounts for the virtual offset correctly.
 */
/**
 * Real measured heights, by turn id, for the life of the window.
 *
 * The virtualizer's own cache dies with the component, so every session
 * switch went back to guessing 200px for an assistant turn — and a measured
 * 900px turn then corrected the list by 700px on mount, under a scroll the
 * user was in the middle of. Measured on the 80-turn fixture: one upward
 * wheel gesture produced 37 height corrections totalling 8,763px.
 *
 * Bounded because a long-lived window can accumulate ids from every chat it
 * has opened; the oldest entries are the ones least likely to be scrolled
 * back into, and losing one costs a single estimate, never correctness.
 */
const measuredHeights = new Map<string, number>();
const MAX_MEASURED_HEIGHTS = 4000;

/** Space above the first turn and below the last, in the virtualizer's own
 *  coordinates so a measured offset and a painted row agree. */
const TRACK_PAD_TOP = 16;
const TRACK_PAD_BOTTOM = 40;

function rememberHeight(id: string, height: number): void {
  if (height <= 0) return;
  if (measuredHeights.size >= MAX_MEASURED_HEIGHTS) {
    const oldest = measuredHeights.keys().next();
    if (!oldest.done) measuredHeights.delete(oldest.value);
  }
  measuredHeights.set(id, height);
}

export function ChatTimeline() {
  const turns = useChat((s) => s.turns);
  const currentMode = useChat((s) => s.mode);
  const streaming = useChat((s) => {
    const last = s.turns[s.turns.length - 1];
    return last?.kind === 'assistant' && last.turn.streaming;
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  // Publish the real scrollbar-gutter width as --vlm-sb on the hub center so
  // the composer wrap can pad by the same amount — the message column and
  // the input box then share ONE axis at every window width (the gutter is
  // symmetric via scrollbar-gutter: stable both-edges below).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const publish = (): void => {
      const gutter = Math.max(0, Math.round((el.offsetWidth - el.clientWidth) / 2));
      // One property, not the attribute: writing `style` whole erased every
      // other inline style the center carried.
      (el.closest('.vlm-hub-center') as HTMLElement | null)?.style.setProperty('--vlm-sb', `${gutter}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // stickyRef.current === true means "auto-scroll should follow new content".
  // Released only by an active upward user scroll; re-engaged when the user
  // returns near the bottom OR sends a fresh message.
  const stickyRef = useRef(true);
  /**
   * The pin's own writes, so the scroll handler can ignore them.
   *
   * Every frame of a stream the pin writes `scrollTop`, the browser fires a
   * scroll event, and the handler reads `scrollHeight`/`clientHeight` back —
   * a forced synchronous layout, once per frame, to answer a question about a
   * gesture that never happened. Marking our own write is the whole fix; a
   * real scroll still arrives with the flag clear.
   */
  const selfScroll = useRef(false);
  const pinToBottom = useCallback((el: HTMLElement) => {
    selfScroll.current = true;
    el.scrollTop = el.scrollHeight;
  }, []);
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

  /**
   * Let go of the bottom before the reader goes somewhere else — a jump, or
   * a fold they opened.
   *
   * A jump fired from the live edge used to do nothing at all: the smooth
   * scroll started, rows mounted and measured on the way, the content-resize
   * observer saw the pin still set and wrote scrollTop back to the bottom —
   * so `j`, `k` and a hit from conversation search were all swallowed while
   * pinned, which is where a reader usually is (measured: the first jump left
   * scrollTop at 52,524 of 53,250; every later one worked, because the first
   * one had released the pin by failing). Asking to be at turn 12 is asking
   * not to be at the bottom.
   */
  const releasePin = useCallback(() => {
    if (!stickyRef.current) return;
    stickyRef.current = false;
    setUserPinned(true);
  }, []);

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

  /**
   * `turns` behind a ref, so `getItemKey` below can be one function for the
   * life of the component.
   *
   * It is read synchronously inside the same render that writes it — the
   * virtualizer calls getItemKey from `getMeasurements()`, which runs during
   * render — so the key a turn gets is always the turn that is on screen.
   */
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  /**
   * Stable by necessity, not by taste.
   *
   * getItemKey is a dependency of the virtualizer's `getMeasurementOptions`
   * memo (virtual-core 3.14, index.js:409), which is in turn what
   * `getMeasurements` is memoised on (:441). Written inline in the options
   * object it was a new function on every render, so both memos missed every
   * time — and a miss with nothing pending rebuilds from index 0 (:478),
   * calling estimateSize for every turn the virtualizer has no measured height
   * for. The reducer replaces `turns` on every streamed delta, so a 200-turn
   * conversation paid 201 content scans per chunk (timeline-estimate.bench).
   * Stable, the memo holds until the list actually changes or a measurement
   * lands, and a measurement only rebuilds from its own index down.
   */
  const getItemKey = useCallback((index: number) => turnsRef.current[index]?.turn.id ?? index, []);

  const virtualizer = useVirtualizer({
    count: turns.length,
    getScrollElement: () => scrollRef.current,
    // The track's breathing room is the VIRTUALIZER's, not CSS padding on the
    // translated wrapper. Both used to be written as `pt-4 pb-10` on two
    // nested divs: the outer one is inert (its only child is absolutely
    // positioned, which offsets from the padding box) and the inner one
    // pushed every row 16px below the offset the virtualizer had computed for
    // it — so scrollToIndex, which /jump-to-turn and j/k both go through,
    // landed a row's top 16px above where that row was drawn. Declared here,
    // the offset is inside the measurements and the two cannot disagree.
    paddingStart: TRACK_PAD_TOP,
    paddingEnd: TRACK_PAD_BOTTOM,
    // Measurements are cached against the TURN, not its position. Keyed by
    // index (the default) they belong to a slot: fork, rewind or edit-and-
    // resubmit shifts every turn after the cut into a neighbour's height and
    // the list re-corrects its way back, which is the jitter this whole
    // section is about. Declared above the hook — it has to keep its identity
    // across renders or the measurement memo it keys never holds.
    getItemKey,
    // A turn's real height, once measured, is remembered for the life of the
    // window (see measuredHeights) — so returning to a conversation, or to a
    // stretch of it scrolled past, starts from the truth instead of a guess.
    // A turn nobody has seen yet is estimated from what it CONTAINS
    // (turn-height.ts); the flat per-kind constants this replaced were wrong
    // by multiples on exactly the turns that are tall enough for the
    // correction to be felt.
    estimateSize: (index) => {
      const turn = turns[index];
      if (!turn) return 120;
      return measuredHeights.get(turn.turn.id) ?? estimateTurnHeight(turn);
    },
    // measureElement is the dynamic-height idiomatic pattern: each item's
    // wrapper div carries ref={virtualizer.measureElement}; a ResizeObserver
    // in the virtualizer fires whenever content changes (streaming growth).
    // Read the observer's own box when it hands us one: asking the element
    // instead forces a synchronous layout to learn what the callback already
    // knows.
    measureElement:
      typeof window !== 'undefined'
        ? (el, entry) => {
            const box = entry?.borderBoxSize?.[0];
            const height = box ? box.blockSize : el.getBoundingClientRect().height;
            const index = Number(el.getAttribute('data-index'));
            const id = turns[index]?.turn.id;
            if (id) rememberHeight(id, height);
            return height;
          }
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
      // Our own pin, echoing back. Nothing to decide, and no layout to read.
      if (selfScroll.current) {
        selfScroll.current = false;
        lastTop = el.scrollTop;
        return;
      }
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

  /**
   * A fold the reader opens stays under the pointer.
   *
   * At the live edge — where a conversation opens — every frame of a fold's
   * animation grew the list, the content observer below saw the pin and wrote
   * `scrollTop` back to the bottom, and the row that was clicked slid up the
   * screen by the height of what it revealed: 255px for a nine-step run,
   * moving under the cursor for the whole 300ms (user report 2026-09-24,
   * "açınca collapse yapınca kasma oluşuyor"). The pin exists to follow
   * content the MODEL adds; a disclosure is the reader choosing to look at
   * something, so it lets go first. Closing one at the bottom clamps
   * `scrollTop` back to the end, and the scroll handler re-pins from there.
   *
   * Capture phase, so the pin is released before React's click handler
   * changes any state — and a button toggled from the keyboard arrives here
   * as a click too.
   */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onClick = (e: MouseEvent): void => {
      if (disclosureControlIn(e.target, el)) releasePin();
    };
    el.addEventListener('click', onClick, true);
    return () => el.removeEventListener('click', onClick, true);
  }, [releasePin]);

  // Handle vlm:jump-to-turn events dispatched by ConversationSearchOverlay.
  // Scrolls the virtualizer to the requested turn index and briefly highlights
  // the row. The pin is never re-engaged here — the jump is a user action, and
  // the reader asked to be somewhere that is not the live edge.
  useEffect(() => {
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    function onJumpToTurn(e: Event): void {
      const { turnIndex } = (e as CustomEvent<{ turnIndex: number }>).detail;
      if (typeof turnIndex !== 'number') return;
      releasePin();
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
  }, [virtualizer, releasePin]);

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
        releasePin();
        virtualizer.scrollToIndex(next, { align: 'center', behavior: 'smooth' });
        return next;
      });
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [turns.length, virtualizer, releasePin]);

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
      pinToBottom(el);
    });
  }, [turns, pinToBottom]);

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
    pinToBottom(el);
  }, [turns, pinToBottom]);

  // The height the virtualizer measures arrives AFTER paint, and a settling
  // turn changes height with no `turns` change to follow it: the ticker and
  // the live line leave, the rows and the changed-files line arrive, the
  // collapse plays out over 220ms. The pin above landed a few px short of the
  // bottom and stayed there (user report 2026-09-02). Follow the measured
  // height too — while pinned, every resize of the content re-pins.
  useEffect(() => {
    const inner = innerRef.current;
    if (!inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!stickyRef.current) return;
      const el = scrollRef.current;
      if (el) pinToBottom(el);
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [pinToBottom]);

  const totalHeight = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden vlm-chat-surface" data-mode={currentMode}>
      <ScopeChip />

      <div
        ref={scrollRef}
        className="relative flex-1 overflow-y-auto"
        // stable both-edges: the scrollbar eats width symmetrically, so the
        // mx-auto column centers on the same axis as the composer below it
        // (without this the message column sat half-a-scrollbar left of the
        // input box — user-reported misalignment).
        style={{ contain: 'layout paint', scrollbarGutter: 'stable both-edges' }}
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
          className="relative mx-auto w-full max-w-[var(--vlm-chat-col)]"
          style={{ height: `${totalHeight}px` }}
        >
          {/* Virtualised items: translated to the offset of the first visible
              item, which already carries paddingStart. The gutter lives here
              and only here — on the track it was inert, since a percentage
              width on an absolutely positioned child resolves against the
              padding box and spans straight back across it. */}
          <div
            className="absolute top-0 left-0 w-full px-[var(--vlm-chat-gutter)]"
            style={{
              transform: `translateY(${virtualItems[0]?.start ?? 0}px)`
            }}
          >
            <div className="flex flex-col">
              {virtualItems.map((vItem) => {
                const tn = turns[vItem.index]!;
                return (
                  <div
                    key={tn.turn.id}
                    // measureElement ref — ResizeObserver drives height tracking
                    ref={virtualizer.measureElement}
                    data-index={vItem.index}
                    // `contain: layout style` scopes a row's layout to itself:
                    // mounting a turn with a code block no longer costs a
                    // recalc across every other mounted turn. NOT `paint` —
                    // that clips, and NOT `size` — the virtualizer measures
                    // this element. Popovers portal out, so the new containing
                    // block reaches nothing that is positioned against the
                    // window.
                    style={{ contain: 'layout style' }}
                    className={
                      'relative pb-2' +
                      (highlightedTurnIndex === vItem.index ? ' vlm-turn-row--highlight' : '')
                    }
                  >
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
        {t('common.tryAgain')}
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

