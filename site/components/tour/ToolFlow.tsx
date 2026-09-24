'use client';

import { useEffect, useRef } from 'react';
import { FileDiff, Undo2 } from 'lucide-react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import s from '../../styles/components/tool-flow.module.scss';
import { scrollToY, setTourPlayer, stopScroll } from '../motion/scroll-to';
import { FLOW, type FlowCall } from '../../content/sections';

/** How much scroll the turn takes while it is pinned, in viewport heights. */
const SCROLL_VH = 2.6;
/** Timeline units: when the first call starts, how far apart the calls are,
 *  and how long each runs before it settles. */
const FIRST_CALL = 0.25;
const CALL_EVERY = 1;
const CALL_RUNS = 0.6;
/** Autoplay: seconds to run the whole turn, and the ease of the page's scroll. */
const PLAY_S = 7;
const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** Where the turn is scrubbed. Below it, and under reduced motion, the flow is
 *  the finished turn and nothing pins. */
const PINNED_QUERY = '(min-width: 1001px) and (prefers-reduced-motion: no-preference)';

function Result({ call }: { call: FlowCall }) {
  if (call.add !== undefined) {
    return (
      <span className={s.meta}>
        <span className={s.add}>+{call.add}</span> <span className={s.del}>−{call.del ?? 0}</span>
      </span>
    );
  }
  return <span className={s.meta}>{call.meta}</span>;
}

/**
 * One turn, as the transcript writes it, and nothing of the window around it.
 *
 * The ask, then the calls, one line each, in the order the agent made them:
 * each arrives running (the app's live wording, with the light passing through
 * it) and settles into what it did and what it got back. A guide runs down the
 * calls the way the app draws one beside a run, lit as far as the turn has
 * gone. Then the answer, and what changed.
 *
 * On a wide screen the flow pins on a stage a screen tall, so nothing above it
 * is left on the screen: the turn sits alone in the middle of the window, and
 * only then does the scroll start running it. Scrolling back un-runs it. Without the scrub (a narrow screen, reduced motion, no
 * JavaScript) it is the finished turn.
 */
export function ToolFlow() {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);

    const mm = gsap.matchMedia();
    mm.add(PINNED_QUERY, () => {
      const q = gsap.utils.selector(el);
      const rows = q('[data-f="row"]') as HTMLElement[];
      const head = q('[data-f="head"]')[0] as HTMLElement | undefined;
      const clocks = q('[data-f="clock"]') as HTMLElement[];
      const lit = q('[data-f="lit"]')[0] as HTMLElement | undefined;
      const flow = q('[data-f="flow"]')[0] as HTMLElement | undefined;
      const answer = q('[data-f="answer"]')[0] as HTMLElement | undefined;
      if (!head || !lit || !flow || !answer || rows.length === 0) return;

      // The part of the flow that has been written is what sits in the middle
      // of the window: the flow is lifted by half of what is still to come,
      // and settles as each line arrives. Measured against the flow's own top,
      // so a lift already applied does not change the answer.
      const lift = (upTo: HTMLElement) => () => {
        const box = flow.getBoundingClientRect();
        return (box.height - (upTo.getBoundingClientRect().bottom - box.top)) / 2;
      };

      const timer = { t: 0 };
      const showClock = (): void => {
        for (const clock of clocks) clock.textContent = `${Math.round(timer.t)}s`;
      };
      gsap.set(rows, { attr: { 'data-state': 'idle' } });
      gsap.set(head, { attr: { 'data-state': 'live' } });
      gsap.set(q('[data-f="answer"], [data-f="result"]'), { autoAlpha: 0, y: 8 });
      gsap.set(lit, { scaleY: 0 });
      showClock();

      const tl = gsap.timeline({ defaults: { ease: 'none' } });
      const last = rows.length - 1;
      tl.fromTo(flow, { y: lift(head) }, { y: lift(rows[0]!), duration: 0.35, ease: 'power1.inOut' }, FIRST_CALL - 0.1);
      rows.forEach((row, i) => {
        const at = FIRST_CALL + i * CALL_EVERY;
        if (i > 0) tl.to(flow, { y: lift(row), duration: 0.35, ease: 'power1.inOut' }, at - 0.1);
        tl.set(row, { attr: { 'data-state': 'live' } }, at);
        tl.set(row, { attr: { 'data-state': 'done' } }, at + CALL_RUNS);
        // The guide reaches each call as it starts.
        if (i > 0) tl.to(lit, { scaleY: i / last, duration: 0.35, ease: 'power1.inOut' }, at - 0.35);
      });
      const settled = FIRST_CALL + last * CALL_EVERY + CALL_RUNS;
      tl.to(timer, { t: FLOW.workedSeconds, duration: settled, onUpdate: showClock }, 0);
      tl.set(head, { attr: { 'data-state': 'done' } }, settled);
      tl.to(flow, { y: lift(answer), duration: 0.35, ease: 'power1.inOut' }, settled + 0.1);
      tl.to(answer, { autoAlpha: 1, y: 0, duration: 0.3, ease: 'power2.out' }, settled + 0.2);
      tl.to(flow, { y: 0, duration: 0.35, ease: 'power1.inOut' }, settled + 0.4);
      tl.to(q('[data-f="result"]'), { autoAlpha: 1, y: 0, duration: 0.3, ease: 'power2.out' }, settled + 0.5);
      // A beat on the finished turn before the pin lets go.
      tl.to({}, { duration: 0.7 }, settled + 0.8);

      const trigger = ScrollTrigger.create({
        trigger: el,
        start: 'top top',
        end: `+=${Math.round(window.innerHeight * SCROLL_VH)}`,
        pin: true,
        scrub: 0.6,
        anticipatePin: 1,
        // The lifts are measured; a resize or a late font re-measures them.
        invalidateOnRefresh: true,
        animation: tl,
      });

      // Autoplay, for the hero's "Watch it work": the page scrolls itself to
      // the flow and through it. It is the scroll a reader would do, so any
      // wheel, touch or key hands control straight back.
      let playing = false;
      setTourPlayer(() => {
        if (playing) return;
        playing = true;
        let cancel: () => void = () => undefined;
        const cancelled = new Promise<'cancelled'>((resolve) => {
          cancel = () => resolve('cancelled');
        });
        const stop = (): void => {
          stopScroll();
          cancel();
        };
        const inputs = ['wheel', 'touchstart', 'keydown'] as const;
        const arm = window.setTimeout(() => {
          for (const e of inputs) window.addEventListener(e, stop, { once: true, passive: true });
        }, 0);
        const until = <T,>(p: Promise<T>) => Promise.race([p, cancelled]);

        void (async () => {
          if ((await until(scrollToY(trigger.start + 2, { duration: 1.4, easing: easeInOut }))) === 'cancelled') return;
          await until(scrollToY(trigger.end - 2, { duration: PLAY_S, easing: easeInOut }));
        })().finally(() => {
          playing = false;
          window.clearTimeout(arm);
          for (const e of inputs) window.removeEventListener(e, stop);
        });
      });

      return () => {
        setTourPlayer(null);
        for (const clock of clocks) clock.textContent = `${FLOW.workedSeconds}s`;
      };
    });

    return () => mm.revert();
  }, []);

  return (
    <div ref={stage} className={s.stage}>
      <div className={s.flow} data-f="flow">
        <p className={s.ask}>“{FLOW.ask}”</p>

        {/* Each label carries its own clock, so the settled one is not set in
            the running one's wider slot. */}
        <p className={s.head} data-f="head" data-state="done">
          <span className={s.labels}>
            <span className={s.live} aria-hidden>
              Working for <span data-f="clock">{FLOW.workedSeconds}s</span>
            </span>
            <span className={s.done}>
              Worked for <span data-f="clock">{FLOW.workedSeconds}s</span>
            </span>
          </span>
        </p>

        <div className={s.calls}>
          <span className={s.guide} aria-hidden>
            <span className={s.lit} data-f="lit" />
          </span>
          <ol className={s.list}>
            {FLOW.calls.map((call, i) => (
              <li key={i} className={s.row} data-f="row" data-state="done">
                <span className={s.node} aria-hidden />
                <span className={s.labels}>
                  <span className={s.live} aria-hidden>
                    {call.live} <code className={s.target}>{call.target}</code>
                  </span>
                  <span className={s.done}>
                    {call.done} <code className={s.target}>{call.target}</code>
                  </span>
                </span>
                <Result call={call} />
              </li>
            ))}
          </ol>
        </div>

        <p className={s.answer} data-f="answer">
          {FLOW.answer}
        </p>

        <div className={s.result} data-f="result">
          <span className={s.changed}>
            {FLOW.result.files}
            <span className={s.add}>+{FLOW.result.add}</span>
            <span className={s.del}>−{FLOW.result.del}</span>
          </span>
          {/* The card's two actions, drawn and not wired: on this page they
              would do nothing, so they are not buttons. */}
          <span className={s.actions} aria-hidden>
            <span className={s.action}>
              <Undo2 size={13} strokeWidth={1.75} />
              Undo
            </span>
            <span className={s.action}>
              <FileDiff size={13} strokeWidth={1.75} />
              Review
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
