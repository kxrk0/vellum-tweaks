import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { PanelRightOpen, ListChecks, FolderOpen } from 'lucide-react';
import { t } from '@/i18n';
import { usePlan, planProgress } from '@/stores/plan';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { collectSources } from '@/lib/session-sources';
import type { PlanStep } from '@shared/types';

const EASE = [0.4, 0, 0.2, 1] as const;

/**
 * PinnedSummary — the conversation's "toggle pinned summary" (Codex register).
 * A compact top-right toggle that opens a persistent panel summarising the
 * session: the current Plan (title + rationale + steps from `update_plan`) and
 * the Sources (files the agent read or edited). Stays pinned open until the
 * toggle is pressed again — no outside-click close. Hidden until a conversation
 * exists. Switching chats loads THAT chat's stored plan, so a long job still
 * shows where it stands after a session switch or a restart.
 */
export const PinnedSummary = memo(function PinnedSummary() {
  const plan = usePlan((s) => s.plan);
  const turns = useChat((s) => s.turns);
  const toolCalls = useChat((s) => s.toolCalls);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const mountedFor = useRef(activeChatId);

  const sources = useMemo(() => collectSources(toolCalls), [toolCalls]);

  // The summary belongs to one conversation. Switching used to CLEAR the plan,
  // which meant coming back to a long job showed nothing — so load that chat's
  // stored plan instead. Skip the first run so mounting doesn't race a live one.
  useEffect(() => {
    if (mountedFor.current === activeChatId) return;
    mountedFor.current = activeChatId;
    void usePlan.getState().loadFor(activeChatId);
    setOpen(false);
  }, [activeChatId]);

  // A background session's plan broadcast carries its own chat id; showing it
  // here would describe work the user isn't looking at.
  const planChatId = usePlan((s) => s.chatId);
  const visiblePlan = planChatId && activeChatId && planChatId !== activeChatId ? null : plan;

  if (turns.length === 0) return null;

  const { done, total } = planProgress(visiblePlan);
  const active = visiblePlan?.steps.find((s) => s.status === 'in_progress') ?? null;
  const title = visiblePlan?.title?.trim() || t('psum.taskPlan');

  return (
    <div className="vlm-psum-row">
      <div className="vlm-psum">
        <button
          type="button"
          className="vlm-psum-trigger"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          title={t('psum.toggle')}
        >
          <PanelRightOpen size={14} strokeWidth={1.75} aria-hidden="true" />
          {visiblePlan && (
            <span className="vlm-psum-count">
              {done}<span className="vlm-plan-count-sep">/</span>{total}
            </span>
          )}
          {active && <span className="vlm-planpin-live" aria-hidden="true" />}
        </button>

        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              className="vlm-psum-panel"
              role="menu"
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: EASE }}
            >
              {/* ── Plan ─────────────────────────────────────────────── */}
              <section className="vlm-psum-section">
                <div className="vlm-psum-secthead">
                  <ListChecks size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span className="vlm-mono-caps vlm-psum-eyebrow">{t('psum.plan')}</span>
                  {visiblePlan && <span className="vlm-psum-tally">{done}/{total}</span>}
                </div>
                {visiblePlan ? (
                  <>
                    <div className="vlm-psum-title">{title}</div>
                    {visiblePlan.summary && <p className="vlm-psum-summary">{visiblePlan.summary}</p>}
                    <span className="vlm-planpin-rail" aria-hidden="true">
                      {visiblePlan.steps.map((s, i) => (
                        <span key={i} className={`vlm-plan-seg vlm-plan-seg--${s.status}`} />
                      ))}
                    </span>
                    <ol className="vlm-plan-steps">
                      {visiblePlan.steps.map((step, i) => (
                        <StepRow key={i} step={step} index={i} reduce={!!reduce} />
                      ))}
                    </ol>
                    {visiblePlan.explanation && <p className="vlm-plan-note">{visiblePlan.explanation}</p>}
                  </>
                ) : (
                  <p className="vlm-psum-empty">{t('psum.noPlan')}</p>
                )}
              </section>

              <div className="vlm-psum-divider" />

              {/* ── Sources ──────────────────────────────────────────── */}
              <section className="vlm-psum-section">
                <div className="vlm-psum-secthead">
                  <FolderOpen size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span className="vlm-mono-caps vlm-psum-eyebrow">{t('psum.sources')}</span>
                  {sources.length > 0 && <span className="vlm-psum-tally">{sources.length}</span>}
                </div>
                {sources.length > 0 ? (
                  <ul className="vlm-psum-srclist">
                    {sources.map((s) => (
                      <li key={s.path} className="vlm-psum-src">
                        <span className={`vlm-psum-src-dot${s.edited ? ' is-edited' : ''}`} aria-hidden="true" />
                        <span className="vlm-psum-src-path" title={s.path}>{s.path}</span>
                        {s.edited && <span className="vlm-psum-src-tag">{t('psum.edited')}</span>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="vlm-psum-empty">{t('psum.noSources')}</p>
                )}
              </section>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
});

function StepRow({ step, index, reduce }: { step: PlanStep; index: number; reduce: boolean }) {
  return (
    <motion.li
      className={`vlm-plan-step vlm-plan-step--${step.status}`}
      initial={reduce ? false : { opacity: 0, x: -4 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.18, delay: reduce ? 0 : Math.min(index * 0.025, 0.16), ease: EASE }}
    >
      <span className="vlm-plan-node" aria-hidden="true" />
      <span className="vlm-plan-step-title">{step.title}</span>
    </motion.li>
  );
}
