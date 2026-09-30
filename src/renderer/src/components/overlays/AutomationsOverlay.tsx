import { useCallback, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, Loader2, Pencil, Play, Plus, Power, Trash2, X } from 'lucide-react';
import type { AutomationDraft, AutomationMode, AutomationTrigger, AutomationView } from '@shared/types';
import { useChat } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { confirm } from '@/components/ConfirmDialog';
import { formatLastRun, formatNextRun, triggerSentence } from '@/lib/automation-wording';
import { useLocaleStore, useT, type TranslationKey } from '@/i18n';

/** Why the last run did not start, in the reader's language when main said which kind; its English otherwise. */
function lastErrorLine(a: AutomationView, tt: (key: TranslationKey, vars?: Record<string, string | number>) => string): string {
  switch (a.lastErrorKind) {
    case 'no-folder':
      return tt('automations.error.noFolder');
    case 'task-failed':
      return tt('automations.error.taskFailed', { detail: a.lastError ?? '' });
    case 'could-not-start':
      return tt('automations.error.couldNotStart', { detail: a.lastError ?? '' });
    default:
      return a.lastError ?? '';
  }
}

/**
 * AutomationsOverlay — the bound project's automations: fleet tasks that run
 * on a timer, at a time of day, or after each commit. Reached with
 * `/automations`, in the same register as `/mcp` — an operation, not a
 * preference.
 *
 * Each row leads with WHEN, as a sentence, because that is the one thing a
 * schedule has to be trusted on; the next and last run follow, and a run
 * that could not start says why in the danger ink. The form replaces the
 * list rather than stacking a dialog on a dialog.
 */

type TriggerKind = AutomationTrigger['kind'];

interface FormState {
  id?: string;
  name: string;
  prompt: string;
  kind: TriggerKind;
  minutes: number;
  at: string;
  /** The label an `issue-label` automation watches. */
  label: string;
  mode: AutomationMode;
  enabled: boolean;
}

/** What an issue watcher offers first: a label that says whose the issue is. */
const DEFAULT_ISSUE_LABEL = 'vellum';
const BLANK_FORM: FormState = { name: '', prompt: '', kind: 'daily', minutes: 60, at: '09:00', label: DEFAULT_ISSUE_LABEL, mode: 'agent', enabled: true };
const TRIGGER_KINDS: readonly TriggerKind[] = ['every', 'daily', 'on-commit', 'pr-review', 'pr-checks', 'pr-mention', 'pr-auto-review', 'issue-label'];
const KIND_LABEL: Record<TriggerKind, TranslationKey> = {
  every: 'automations.kindEvery',
  daily: 'automations.kindDaily',
  'on-commit': 'automations.kindCommit',
  'pr-review': 'automations.kindPrReview',
  'pr-checks': 'automations.kindPrChecks',
  'pr-mention': 'automations.kindPrMention',
  'pr-auto-review': 'automations.kindPrAutoReview',
  'issue-label': 'automations.kindIssues',
};
/** A PR or issue automation fixes code; main refuses any other mode, so the
 *  form does not offer one. */
const isWatchKind = (k: TriggerKind): boolean =>
  k === 'pr-review' || k === 'pr-checks' || k === 'pr-mention' || k === 'pr-auto-review' || k === 'issue-label';
const MODES: readonly AutomationMode[] = ['agent', 'ask', 'debug'];
/** Mirrors `MIN_INTERVAL_MINUTES` in main's schedule.ts, which is the check
 *  that decides; this only stops the spinner offering a value it refuses. */
const MIN_MINUTES = 15;
/** Mirrors `MAX_LABEL_CHARS` in main's schedule.ts, GitHub's own limit. */
const MAX_LABEL_CHARS = 50;

function formFrom(a: AutomationView): FormState {
  return {
    id: a.id,
    name: a.name,
    prompt: a.prompt,
    kind: a.trigger.kind,
    minutes: a.trigger.kind === 'every' ? a.trigger.minutes : 60,
    at: a.trigger.kind === 'daily' ? a.trigger.at : '09:00',
    label: a.trigger.kind === 'issue-label' ? a.trigger.label : DEFAULT_ISSUE_LABEL,
    mode: a.mode,
    enabled: a.enabled,
  };
}

function draftFrom(f: FormState): AutomationDraft {
  const trigger: AutomationTrigger =
    f.kind === 'every'
      ? { kind: 'every', minutes: f.minutes }
      : f.kind === 'daily'
        ? { kind: 'daily', at: f.at }
        : f.kind === 'issue-label'
          ? { kind: 'issue-label', label: f.label }
          : { kind: f.kind };
  return { ...(f.id ? { id: f.id } : {}), name: f.name, prompt: f.prompt, trigger, mode: f.mode, enabled: f.enabled };
}

export function AutomationsOverlay() {
  const tt = useT();
  const locale = useLocaleStore((s) => s.locale);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AutomationView[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());
  const ids = useId();

  const load = useCallback(async () => {
    try {
      setItems(await window.api.automations.list());
      setFailure(null);
    } catch (err) {
      setFailure(unwrapIpcError(err));
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    const openPanel = (): void => {
      setOpen(true);
      setForm(null);
      void load();
    };
    window.addEventListener('vlm:open-automations', openPanel);
    return () => window.removeEventListener('vlm:open-automations', openPanel);
  }, [load]);

  // Live while open: a run that lands on its own, and the task it started
  // finishing (which is what clears "Running").
  useEffect(() => {
    if (!open) return;
    const offChanged = window.api.automations.onChanged(() => void load());
    const offTasks = window.api.background.onUpdate(() => void load());
    return () => {
      offChanged();
      offTasks();
    };
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (form) setForm(null);
      else setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, form]);

  const act = async (id: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await fn();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
      await load();
    }
  };

  const runNow = (a: AutomationView): Promise<void> =>
    act(a.id, async () => {
      const after = await window.api.automations.runNow(a.id);
      if (!after) return;
      if (after.lastError && after.lastRunAt !== a.lastRunAt) {
        toast.error(lastErrorLine(after, tt));
        return;
      }
      toast.success(tt('automations.started', { name: a.name }));
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    });

  const remove = async (a: AutomationView): Promise<void> => {
    const ok = await confirm({
      title: tt('automations.deleteConfirmTitle', { name: a.name }),
      body: tt('automations.deleteConfirmBody'),
      confirmLabel: tt('common.delete'),
      danger: true,
    });
    if (ok) await act(a.id, () => window.api.automations.remove(a.id));
  };

  const save = async (): Promise<void> => {
    if (!form) return;
    setSaving(true);
    try {
      const result = await window.api.automations.save(draftFrom(form));
      if (!result.ok) {
        setFormError(result.reason);
        return;
      }
      toast.success(tt('automations.saved', { name: result.automation.name }));
      setForm(null);
      await load();
    } catch (err) {
      setFormError(unwrapIpcError(err));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const edit = (next: FormState): void => {
    setForm(next);
    setFormError(null);
  };
  const patch = (p: Partial<FormState>): void => {
    if (form) edit({ ...form, ...p });
  };

  return createPortal(
    <div
      className="vlm-quickfile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label={tt('automations.title')}
    >
      <div className="vlm-mcp-panel vlm-auto-panel">
        <header className="vlm-mcp-head">
          <CalendarClock size={13} strokeWidth={1.8} aria-hidden />
          <span className="flex-1">{form ? (form.id ? tt('automations.editTitle') : tt('automations.new')) : tt('automations.title')}</span>
          {!form && workspaceRoot && items.length > 0 && (
            <button
              type="button"
              className="vlm-mcp-icon-btn"
              onClick={() => edit({ ...BLANK_FORM })}
              title={tt('automations.new')}
              aria-label={tt('automations.new')}
            >
              <Plus size={13} strokeWidth={1.9} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="vlm-mcp-icon-btn"
            onClick={() => (form ? setForm(null) : setOpen(false))}
            title={tt('common.cancel')}
            aria-label={tt('common.cancel')}
          >
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </header>

        {form ? (
          <form
            className="vlm-auto-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="vlm-auto-field" htmlFor={`${ids}-name`}>
              {tt('automations.formName')}
            </label>
            <input
              id={`${ids}-name`}
              className="vlm-auto-input"
              value={form.name}
              maxLength={80}
              placeholder={tt('automations.formNamePlaceholder')}
              onChange={(e) => patch({ name: e.target.value })}
              autoFocus
            />

            <label className="vlm-auto-field" htmlFor={`${ids}-prompt`}>
              {tt('automations.formPrompt')}
            </label>
            <textarea
              id={`${ids}-prompt`}
              className="vlm-auto-input vlm-auto-prompt"
              value={form.prompt}
              rows={4}
              placeholder={tt('automations.formPromptPlaceholder')}
              onChange={(e) => patch({ prompt: e.target.value })}
            />

            <span className="vlm-auto-field" id={`${ids}-when`}>
              {tt('automations.formWhen')}
            </span>
            <div className="vlm-auto-choices" role="radiogroup" aria-labelledby={`${ids}-when`}>
              {TRIGGER_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={form.kind === kind}
                  className={`vlm-auto-choice${form.kind === kind ? ' is-on' : ''}`}
                  onClick={() => patch(isWatchKind(kind) ? { kind, mode: 'agent' } : { kind })}
                >
                  {tt(KIND_LABEL[kind])}
                </button>
              ))}
            </div>
            {form.kind === 'every' && (
              <div className="vlm-auto-inline">
                <label htmlFor={`${ids}-minutes`}>{tt('automations.formEvery')}</label>
                <input
                  id={`${ids}-minutes`}
                  className="vlm-auto-input vlm-auto-short"
                  type="number"
                  min={MIN_MINUTES}
                  step={5}
                  value={form.minutes}
                  onChange={(e) => patch({ minutes: Number(e.target.value) })}
                />
                <span>{tt('automations.formMinutes')}</span>
              </div>
            )}
            {form.kind === 'daily' && (
              <div className="vlm-auto-inline">
                <label htmlFor={`${ids}-at`}>{tt('automations.formAt')}</label>
                <input
                  id={`${ids}-at`}
                  className="vlm-auto-input vlm-auto-short"
                  type="time"
                  value={form.at}
                  onChange={(e) => patch({ at: e.target.value })}
                />
              </div>
            )}
            {form.kind === 'on-commit' && <p className="vlm-auto-hint">{tt('automations.commitHint')}</p>}
            {form.kind === 'issue-label' && (
              <>
                <div className="vlm-auto-inline">
                  <label htmlFor={`${ids}-label`}>{tt('automations.formLabel')}</label>
                  <input
                    id={`${ids}-label`}
                    className="vlm-auto-input vlm-auto-short"
                    value={form.label}
                    maxLength={MAX_LABEL_CHARS}
                    onChange={(e) => patch({ label: e.target.value })}
                  />
                </div>
                <p className="vlm-auto-hint">{tt('automations.issueHint', { label: form.label.trim() || DEFAULT_ISSUE_LABEL })}</p>
              </>
            )}
            {(form.kind === 'pr-review' || form.kind === 'pr-checks' || form.kind === 'pr-mention' || form.kind === 'pr-auto-review') && (
              <p className="vlm-auto-hint">
                {tt(
                  form.kind === 'pr-checks'
                    ? 'automations.prChecksHint'
                    : form.kind === 'pr-mention'
                      ? 'automations.prMentionHint'
                      : form.kind === 'pr-auto-review'
                        ? 'automations.prAutoReviewHint'
                        : 'automations.prReviewHint'
                )}
              </p>
            )}

            {!isWatchKind(form.kind) && (
            <>
            <span className="vlm-auto-field" id={`${ids}-mode`}>
              {tt('automations.formMode')}
            </span>
            <div className="vlm-auto-choices" role="radiogroup" aria-labelledby={`${ids}-mode`}>
              {MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={form.mode === mode}
                  className={`vlm-auto-choice${form.mode === mode ? ' is-on' : ''}`}
                  onClick={() => patch({ mode })}
                >
                  {mode === 'agent' ? tt('automations.modeAgent') : mode === 'ask' ? tt('automations.modeAsk') : tt('automations.modeDebug')}
                </button>
              ))}
            </div>
            <p className="vlm-auto-hint">
              {form.mode === 'ask' ? tt('automations.modeAskHint') : form.mode === 'debug' ? tt('automations.modeDebugHint') : tt('automations.modeAgentHint')}
            </p>
            </>
            )}

            {formError && (
              <p className="vlm-mcp-error vlm-auto-form-error" role="alert">
                {formError}
              </p>
            )}
            <div className="vlm-auto-form-actions">
              <button type="button" className="vlm-auto-btn" onClick={() => setForm(null)}>
                {tt('common.cancel')}
              </button>
              <button type="submit" className="vlm-auto-btn is-primary" disabled={saving}>
                {saving && <Loader2 size={12} className="animate-spin" aria-hidden />}
                {tt('automations.save')}
              </button>
            </div>
          </form>
        ) : (
          <>
            {!workspaceRoot ? (
              <p className="vlm-mcp-empty">{tt('automations.noProject')}</p>
            ) : failure ? (
              <p className="vlm-mcp-error vlm-auto-form-error">{failure}</p>
            ) : items.length === 0 ? (
              <div className="vlm-auto-empty">
                <p>{tt('automations.none')}</p>
                <button type="button" className="vlm-auto-btn is-primary" onClick={() => edit({ ...BLANK_FORM })}>
                  <Plus size={12} strokeWidth={2} aria-hidden />
                  {tt('automations.new')}
                </button>
              </div>
            ) : (
              <ul className="vlm-mcp-list">
                {items.map((a) => (
                  <li key={a.id} className={`vlm-mcp-row${a.enabled ? '' : ' is-off'}`}>
                    <div className="vlm-mcp-row-head">
                      <span
                        className={`vlm-mcp-dot${a.running ? ' is-pulsing' : ''}`}
                        style={{ background: a.running ? 'var(--success)' : a.enabled ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                        aria-hidden
                      />
                      <span className="vlm-auto-name">
                        <span className="truncate">{a.name}</span>
                        {!a.enabled && <span className="vlm-mcp-off">{tt('automations.off')}</span>}
                      </span>
                      <div className="vlm-mcp-actions">
                        <button
                          type="button"
                          className="vlm-mcp-icon-btn"
                          disabled={busy[a.id] || a.running}
                          onClick={() => void runNow(a)}
                          title={tt('automations.runNow')}
                          aria-label={tt('automations.runNow')}
                        >
                          {busy[a.id] ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Play size={12} strokeWidth={1.9} aria-hidden />}
                        </button>
                        <button
                          type="button"
                          className="vlm-mcp-icon-btn"
                          disabled={busy[a.id]}
                          onClick={() => void act(a.id, () => window.api.automations.setEnabled(a.id, !a.enabled))}
                          title={a.enabled ? tt('automations.turnOff') : tt('automations.turnOn')}
                          aria-label={a.enabled ? tt('automations.turnOff') : tt('automations.turnOn')}
                          aria-pressed={a.enabled}
                        >
                          <Power size={12} strokeWidth={1.9} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="vlm-mcp-icon-btn"
                          onClick={() => edit(formFrom(a))}
                          title={tt('common.edit')}
                          aria-label={tt('common.edit')}
                        >
                          <Pencil size={12} strokeWidth={1.9} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="vlm-mcp-icon-btn"
                          disabled={busy[a.id]}
                          onClick={() => void remove(a)}
                          title={tt('common.delete')}
                          aria-label={tt('common.delete')}
                        >
                          <Trash2 size={12} strokeWidth={1.9} aria-hidden />
                        </button>
                      </div>
                    </div>
                    <div className="vlm-auto-when">{triggerSentence(a.trigger, tt)}</div>
                    <div className="vlm-auto-times">
                      {a.running ? (
                        <span>{tt('automations.running')}</span>
                      ) : a.nextRunAt !== null ? (
                        <span>{tt('automations.next', { when: formatNextRun(a.nextRunAt, now, locale, tt) })}</span>
                      ) : null}
                      <span>
                        {a.lastRunAt !== undefined ? tt('automations.last', { when: formatLastRun(a.lastRunAt, now, locale) }) : tt('automations.never')}
                      </span>
                    </div>
                    {a.lastError && <p className="vlm-mcp-error">{lastErrorLine(a, tt)}</p>}
                  </li>
                ))}
              </ul>
            )}
            {workspaceRoot && <p className="vlm-auto-note">{tt('automations.note')}</p>}
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
