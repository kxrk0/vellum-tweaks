import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  ChevronRight,
  ChevronDown,
  Copy,
  Check,
  Play,
  Edit2,
  X as XIcon,
  RefreshCw,
  FileText
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { usePlan } from '@/stores/plan';
import { usePermissions } from '@/stores/permissions';
import { host } from '@/lib/host';
import { toast } from '@/lib/toast';
import { approvedPlanPrompt } from '@/lib/plan-prompt';
import { peekFile } from '@/lib/file-peek';
import { parsePlan, type ParsedPlan } from '@/lib/parse-plan';
import { recordPlanDecision, getPlanDecision, setLastApprovedSig, isLastApprovedPlan } from '@/lib/plan-decisions';
import { planProgress } from '@/stores/plan';
import { t, useT, pluralKey } from '@/i18n';
import { REMARK_PLUGINS, ANSWER_MARKDOWN } from './markdown-config';

/**
 * Plan review surface — split out of MessageBubble (slice 3 of the file
 * split). PlanReviewCard renders a parsed [PLAN_READY] turn as an editable,
 * approvable card; PlanEditor is its historical alias.
 */

export function PlanReviewCard({ text, streaming }: { text: string; streaming: boolean }) {
  const tt = useT();
  const [editedRaw, setEditedRaw] = useState(text);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());
  const [editMode, setEditMode]   = useState(false);
  // execState: null = idle, 'submitted' = approved/rejected, 'regenerating' = feedback sent
  const [execState, setExecState] = useState<null | 'submitted' | 'regenerating'>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const regenTextareaRef = useRef<HTMLTextAreaElement>(null);

  // While the plan is still streaming, mirror the growing text so the structured
  // card fills in live; once it completes, stop syncing so the user's edits stick.
  useEffect(() => {
    if (streaming) setEditedRaw(text);
  }, [streaming, text]);

  // The plan is derived from the (live or edited) text — no frozen copy.
  const livePlan = useMemo<ParsedPlan>(() => parsePlan(editedRaw), [editedRaw]);

  // Regenerate feedback pane state
  const [regenMode, setRegenMode] = useState(false);
  const [regenFeedback, setRegenFeedback] = useState('');

  const setMode  = useChat((s) => s.setMode);

  // Auto-size edit textarea
  useEffect(() => {
    if (!editMode || !textareaRef.current) return;
    const el = textareaRef.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [editMode, editedRaw]);

  // Auto-focus regen textarea when pane opens
  useEffect(() => {
    if (regenMode && regenTextareaRef.current) {
      regenTextareaRef.current.focus();
    }
  }, [regenMode]);

  const toggleStep = useCallback((n: number) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }, []);

  const handleApprove = useCallback(async () => {
    // 1. Switch store mode to agent
    setMode('agent');
    // 2. Sync main process — change-mode first, then send the plan wrapped in an
    //    explicit execute directive (bare plan text reads as "re-explain" to a
    //    weaker model; approvedPlanPrompt makes "approve" mean "do it now").
    host.send({ type: 'change-mode', mode: 'agent' });
    // Restore write permissions BEFORE executing — /plan put us in read-only
    // 'plan' permission mode for the research phase. Await so the engine flips
    // before the agent's first tool call, or that call would be denied.
    await usePermissions.getState().exitPlanMode();
    host.send({ type: 'send-message', text: approvedPlanPrompt(editedRaw.trim()) });
    // 3. Surface the approved plan in the pinned summary (top-right). The
    //    [PLAN_READY] flow never goes through the update_plan tool, so without
    //    this the pin stayed "No plan yet" after approval. Steps start pending;
    //    if the agent calls update_plan while executing, its broadcast takes over.
    usePlan.getState().setPlan({
      title: livePlan.title,
      summary: livePlan.summary,
      steps: livePlan.steps.map((s) => ({ title: s.title, status: 'pending' as const })),
      updatedAt: Date.now(),
    });
    // The receipt card can't tell approve from reject by the transcript
    // alone — record the decision so it stays truthful across reloads.
    recordPlanDecision(livePlan.raw, 'approved');
    setLastApprovedSig(livePlan.raw);
    setExecState('submitted');
  }, [setMode, editedRaw, livePlan]);

  const handleReject = useCallback(() => {
    // Planning cancelled — leave read-only plan mode, restoring the prior mode.
    void usePermissions.getState().exitPlanMode();
    recordPlanDecision(livePlan.raw, 'rejected');
    setExecState('submitted');
  }, [livePlan]);

  const handleSaveEdit = useCallback(() => {
    // livePlan derives from editedRaw via useMemo — just leave edit mode.
    setEditMode(false);
  }, []);

  const handleOpenFile = useCallback((relPath: string) => {
    void window.api.editor.openFile(relPath);
  }, []);

  const handleRegenSubmit = useCallback(() => {
    const feedback = regenFeedback.trim();
    if (!feedback) return;

    // Still planning — read-only 'plan' permission mode stays active (we don't
    // exit it), so the revised pass also can't touch files until approved.
    const prompt = `Revise the previous plan with this feedback:\n\n${feedback}\n\nFor reference, the previous plan was:\n\n${livePlan.raw}\n\nKeep the same \`[PLAN_READY]\` marker conventions. If the feedback rejects the whole approach, propose a different plan rather than minor edits.`;

    host.send({ type: 'send-message', text: prompt });
    setExecState('regenerating');
  }, [regenFeedback, livePlan.raw]);

  // Keyboard shortcuts: a=approve, r=reject, e=edit, g=regenerate
  // Only fire when no input/textarea has focus (to avoid interfering with typing)
  useEffect(() => {
    if (execState !== null || streaming) return;

    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case 'a':
          e.preventDefault();
          handleApprove();
          break;
        case 'r':
          e.preventDefault();
          handleReject();
          break;
        case 'e':
          e.preventDefault();
          setEditMode((v) => !v);
          break;
        case 'g':
          e.preventDefault();
          setRegenMode((v) => {
            // If opening, focus will happen via the useEffect above
            return !v;
          });
          break;
        case 'Escape':
          if (regenMode) {
            e.preventDefault();
            setRegenMode(false);
          } else if (editMode) {
            e.preventDefault();
            setEditMode(false);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [execState, streaming, handleApprove, handleReject, regenMode, editMode]);

  if (execState === 'submitted') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border-faint)] bg-[var(--bg-surface)] px-3 py-1.5 mt-2">
        <Check className="h-3 w-3 text-[var(--success)]" />
        <span className="vlm-mono-caps text-[9.5px]">{tt('plan.submitted')}</span>
      </div>
    );
  }

  if (execState === 'regenerating') {
    return (
      <div className="flex items-center gap-2 rounded-md border border-[var(--border-faint)] bg-[var(--bg-surface)] px-3 py-1.5 mt-2">
        <RefreshCw className="h-3 w-3 text-[var(--text-muted)] animate-spin" />
        <span className="vlm-mono-caps text-[9.5px]">{tt('plan.regenerating')}</span>
      </div>
    );
  }

  const { steps, files, title: planTitle, summary: planSummary } = livePlan;

  return (
    <div className={`vlm-plan-card vlm-surface-card mt-2${streaming ? ' is-writing' : ''}`}>
      {/* ── Header ── */}
      <header className="vlm-plan-card-header">
        {streaming && <span className="vlm-plan-writing-dot" aria-hidden="true" />}
        <span className="vlm-mono-caps text-[9px]">{tt(streaming ? 'plan.writing' : 'plan.ready')}</span>
        {steps.length > 0 && (
          <span className="vlm-plan-card-meta-chip">
            {tt(pluralKey('plan.steps', steps.length), { count: steps.length })}
            {files.length > 0 && (
              <>
                <span className="vlm-plan-card-sep" />
                {tt(pluralKey('plan.files', files.length), { count: files.length })}
              </>
            )}
          </span>
        )}
      </header>

      {/* ── Spec — the plan's thesis: name + approach, above the steps ── */}
      {(planTitle || planSummary) && (
        <div className="vlm-plan-spec">
          {planTitle && <div className="vlm-plan-spec-title">{planTitle}</div>}
          {planSummary && <p className="vlm-plan-spec-summary">{planSummary}</p>}
        </div>
      )}

      {/* ── Steps ── */}
      <div className="vlm-plan-card-steps">
        {steps.map((step) => {
          const open = expandedSteps.has(step.number);
          return (
            <div key={step.number} className={cn('vlm-plan-step', open && 'is-open')}>
              <button
                type="button"
                className="vlm-plan-step-header"
                onClick={() => toggleStep(step.number)}
                aria-expanded={open}
              >
                <span className="vlm-plan-step-sigil">{step.number}</span>
                <span className="vlm-plan-step-title">{step.title || tt('plan.step', { n: step.number })}</span>
                {step.actionCount > 0 && (
                  <span className="vlm-plan-action-chip">
                    {tt(pluralKey('plan.actions', step.actionCount), { count: step.actionCount })}
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    'vlm-plan-step-chevron',
                    open && 'is-open'
                  )}
                  size={11}
                />
              </button>

              {/* Collapsible body — CSS grid trick for smooth height */}
              <div className={cn('vlm-plan-step-body-wrap', open && 'is-open')} aria-hidden={!open}>
                <div className="overflow-hidden">
                  <div className="vlm-plan-step-body vlm-composer-md">
                    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
                      {step.body}
                    </ReactMarkdown>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Files affected ── */}
      {files.length > 0 && (
        <div className="vlm-plan-files-panel">
          <div className="vlm-plan-files-header">
            <FileText size={10} className="text-[var(--text-muted)]" />
            <span className="vlm-mono-caps text-[9px]">{tt('plan.filesAffected')}</span>
          </div>
          <ul className="vlm-plan-files-list">
            {files.map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  className="vlm-plan-file-row"
                  onClick={() => handleOpenFile(f.path)}
                  title={tt('plan.openFile', { path: f.path })}
                >
                  <span className={cn('vlm-plan-file-status', `is-${f.status}`)} />
                  <span className="vlm-plan-file-path">{f.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Edit textarea ── */}
      {editMode && (
        <div className="vlm-plan-edit-pane">
          <textarea
            ref={textareaRef}
            value={editedRaw}
            onChange={(e) => setEditedRaw(e.target.value)}
            className="vlm-plan-edit-textarea"
            spellCheck={false}
            rows={4}
          />
          <div className="vlm-plan-edit-actions">
            <button
              type="button"
              className="vlm-plan-edit-cancel"
              onClick={() => { setEditedRaw(editedRaw); setEditMode(false); }}
            >
              {tt('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-plan-edit-save"
              onClick={handleSaveEdit}
            >
              {tt('common.save')}
            </button>
          </div>
        </div>
      )}

      {/* ── Regenerate feedback pane ── */}
      {regenMode && (
        <div className="vlm-plan-regen-pane">
          <textarea
            ref={regenTextareaRef}
            value={regenFeedback}
            onChange={(e) => setRegenFeedback(e.target.value)}
            className="vlm-plan-regen-textarea"
            placeholder={tt('plan.regenPlaceholder')}
            spellCheck={false}
            rows={3}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleRegenSubmit();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setRegenMode(false);
              }
            }}
          />
          <div className="vlm-plan-edit-actions">
            <button
              type="button"
              className="vlm-plan-edit-cancel"
              onClick={() => setRegenMode(false)}
            >
              {tt('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-plan-edit-save"
              onClick={handleRegenSubmit}
              disabled={!regenFeedback.trim()}
            >
              {tt('plan.regeneratePlan')}
            </button>
          </div>
        </div>
      )}

      {/* ── Footer ── while writing, a quiet drafting line stands in for the
           action bar (the plan isn't approvable yet); it settles into the three
           ghost actions + white primary once the plan completes. Each shortcut
           lives ON its button as a mono kbd badge. */}
      {streaming ? (
        <div className="vlm-plan-drafting">
          <span className="vlm-plan-writing-dot" aria-hidden="true" />
          {tt('plan.drafting')}
        </div>
      ) : (
        <footer className="vlm-plan-card-footer">
          <button
            type="button"
            className="vlm-plan-btn vlm-plan-btn--reject"
            onClick={handleReject}
            title={tt('plan.rejectTitle')}
          >
            <XIcon size={11} />
            {tt('plan.reject')}
            <span className="vlm-plan-btn-key" aria-hidden="true">r</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn"
            onClick={() => setEditMode((v) => !v)}
            aria-pressed={editMode}
          >
            <Edit2 size={11} />
            {tt('plan.edit')}
            <span className="vlm-plan-btn-key" aria-hidden="true">e</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn"
            onClick={() => setRegenMode((v) => !v)}
            aria-pressed={regenMode}
            title={tt('plan.regenerateTitle')}
          >
            <RefreshCw size={11} />
            {tt('plan.regenerate')}
            <span className="vlm-plan-btn-key" aria-hidden="true">g</span>
          </button>
          <button
            type="button"
            className="vlm-plan-btn-approve"
            onClick={handleApprove}
            autoFocus
          >
            <Play size={11} />
            {tt('plan.approveRun')}
            <span className="vlm-plan-btn-key" aria-hidden="true">a</span>
          </button>
        </footer>
      )}
    </div>
  );
}

/* Keep the old export name so the call site in AssistantMessageInner
   doesn't need changing — we just swap the implementation. */
export const PlanEditor = PlanReviewCard;

/**
 * PlanApprovedCard — a plan's afterlife. Once the user approves, plan mode
 * exits and the review card disappears; without this the turn degraded to
 * raw markdown with a stray [PLAN_READY] tail. Renders instead as a quiet
 * receipt: check + APPROVED eyebrow, the plan title, a step count, and the
 * full plan folded away for reference.
 */
export function PlanApprovedCard({ planText }: { planText: string }) {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parsePlan(planText), [planText]);
  const stepCount = parsed.steps.length;
  // Approve and reject leave identical transcripts — the recorded decision
  // (click-time, localStorage) picks the label; unknown stays neutral.
  const decision = useMemo(() => getPlanDecision(planText), [planText]);
  const DecisionIcon = decision === 'approved' ? Check : decision === 'rejected' ? XIcon : FileText;

  // The most recently approved plan binds to the live update_plan stream —
  // its receipt shows execution progress (2/6) instead of a static count.
  const isLive = decision === 'approved' && isLastApprovedPlan(planText);
  const activePlan = usePlan((s) => (isLive ? s.plan : null));
  const progress = activePlan ? planProgress(activePlan) : null;

  return (
    <div className="vlm-plan-approved">
      <button
        type="button"
        className="vlm-plan-approved-head"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <DecisionIcon
          size={12}
          strokeWidth={2.5}
          className={cn(
            'vlm-plan-approved-check',
            decision === 'rejected' && 'vlm-plan-approved-check--rejected',
            decision == null && 'vlm-plan-approved-check--neutral'
          )}
          aria-hidden
        />
        <span className="vlm-plan-approved-label">
          {decision === 'approved'
            ? tt('plan.approvedLabel')
            : decision === 'rejected'
              ? tt('plan.rejectedLabel')
              : tt('plan.approvedUntitled')}
        </span>
        <span className="vlm-plan-approved-title">
          {parsed.title || tt('plan.approvedUntitled')}
        </span>
        {progress && progress.total > 0 ? (
          <span
            className={cn(
              'vlm-plan-approved-count',
              progress.done === progress.total && 'vlm-plan-approved-count--done'
            )}
          >
            {progress.done}/{progress.total}
          </span>
        ) : stepCount > 0 ? (
          <span className="vlm-plan-approved-count">
            {tt(pluralKey('plan.stepCount', stepCount), { count: stepCount })}
          </span>
        ) : null}
        <ChevronRight
          size={12}
          strokeWidth={2}
          className={cn('vlm-plan-approved-caret', open && 'is-open')}
          aria-hidden
        />
      </button>
      {open && (
        <div className="vlm-plan-approved-body">
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
            {planText}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
}