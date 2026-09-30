import { useCallback, useEffect, useId, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { History, Loader2, Radar, X } from 'lucide-react';
import type { SentinelConfig, SentinelFinishTier, SentinelGoalIdea, SentinelLookable, SentinelProposal, SentinelStartTier } from '@shared/types';
import { proposalWord } from '../hub/SentinelSection';
import { heldSentence } from '@/lib/sentinel-held';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useLocaleStore, useT, type TranslationKey } from '@/i18n';

/**
 * SentinelOverlay — the sentinel's three answers, given once: what the
 * project should become, whether it may start work itself, and what becomes
 * of work that finished green. Plus the paths no task of its may touch —
 * the "never" the harness enforces, not a wish in a prompt.
 *
 * Every choice says in plain words what it does to the user's project; the
 * git word is in brackets for whoever knows it. Main validates; this only
 * collects. Opened by `vlm:open-sentinel` (the section's goal line and gear);
 * with `detail.runner` it edits that runner's sentinel instead, which never
 * merges into its own checkout, so that choice is not offered there.
 */

/** The cadences main's `SENTINEL_CADENCES_MINUTES` accepts. */
const CADENCES: ReadonlyArray<{ minutes: number; key: TranslationKey }> = [
  { minutes: 30, key: 'sentinel.every30' },
  { minutes: 60, key: 'sentinel.every60' },
  { minutes: 180, key: 'sentinel.every180' },
  { minutes: 1440, key: 'sentinel.everyDay' },
];
const STARTS: ReadonlyArray<{ tier: SentinelStartTier; key: TranslationKey }> = [
  { tier: 'ask', key: 'sentinel.startAsk' },
  { tier: 'auto', key: 'sentinel.startAuto' },
];
const FINISHES: ReadonlyArray<{ tier: SentinelFinishTier; key: TranslationKey; hint: TranslationKey }> = [
  { tier: 'ask', key: 'sentinel.finishAsk', hint: 'sentinel.finishAskHint' },
  { tier: 'merge', key: 'sentinel.finishMerge', hint: 'sentinel.finishMergeHint' },
  { tier: 'pr', key: 'sentinel.finishPr', hint: 'sentinel.finishPrHint' },
];
const IDEA_KEY: Record<SentinelGoalIdea, TranslationKey> = {
  tests: 'sentinel.ideaTests',
  types: 'sentinel.ideaTypes',
  lint: 'sentinel.ideaLint',
  readme: 'sentinel.ideaReadme',
};
const DISMISS_WORD: Record<NonNullable<SentinelProposal['dismissReason']>, TranslationKey> = {
  'not-needed': 'sentinel.dismissNotNeeded',
  wrong: 'sentinel.dismissWrong',
  later: 'sentinel.dismissLater',
};
const LOOKABLE: ReadonlyArray<{ id: SentinelLookable; key: TranslationKey }> = [
  { id: 'issues', key: 'sentinel.sourceIssue' },
  { id: 'checks', key: 'sentinel.sourceChecks' },
  { id: 'markers', key: 'sentinel.sourceMarker' },
];
const BLANK: SentinelConfig = { goal: '', enabled: true, everyMinutes: 180, start: 'ask', finish: 'ask', neverTouch: [], looksAt: ['issues', 'checks', 'markers'] };

export function SentinelOverlay(): ReactElement | null {
  const tt = useT();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [runner, setRunner] = useState<string | null>(null);
  const [form, setForm] = useState<SentinelConfig>(BLANK);
  const [neverText, setNeverText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<SentinelProposal[] | null>(null);
  const locale = useLocaleStore((s) => s.locale);
  const [ideas, setIdeas] = useState<SentinelGoalIdea[]>([]);

  useEffect(() => {
    const show = (e: Event): void => {
      setError(null);
      setHistory(null);
      const target = (e as CustomEvent<{ runner?: string } | undefined>).detail?.runner ?? null;
      setRunner(target);
      (target ? window.api.remote.sentinelGet(target) : window.api.sentinel.get())
        .then((v) => {
          // A goal saved before `looksAt` existed reads everything, as it did.
          const config = { ...BLANK, ...(v.config ?? {}) };
          setForm(config);
          setNeverText(config.neverTouch.join('\n'));
          setOpen(true);
          // Starting points for an empty goal, read from this repository; a runner's is not read here.
          setIdeas([]);
          if (!v.config && !target) void window.api.sentinel.goalIdeas().then(setIdeas).catch(() => setIdeas([]));
        })
        .catch((err: unknown) => toast.error(unwrapIpcError(err)));
    };
    window.addEventListener('vlm:open-sentinel', show);
    return () => window.removeEventListener('vlm:open-sentinel', show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const save = useCallback(async (): Promise<void> => {
    setSaving(true);
    try {
      const neverTouch = neverText.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
      const config = { ...form, neverTouch };
      if (runner) {
        // A runner answers a refusal as an error with its reason.
        await window.api.remote.sentinelCall(runner, { action: 'save', config });
      } else {
        const result = await window.api.sentinel.save(config);
        if (!result.ok) {
          setError(result.reason);
          return;
        }
      }
      toast.success(tt('sentinel.saved'));
      setOpen(false);
    } catch (err) {
      setError(unwrapIpcError(err));
    } finally {
      setSaving(false);
    }
  }, [form, neverText, runner, tt]);

  if (!open) return null;
  const patch = (p: Partial<SentinelConfig>): void => {
    setForm((f) => ({ ...f, ...p }));
    setError(null);
  };
  const finishes = runner ? FINISHES.filter((f) => f.tier !== 'merge') : FINISHES;
  const finishHint = FINISHES.find((f) => f.tier === form.finish)!.hint;
  const title = runner ? tt('sentinel.runnerTitle', { runner }) : tt('sentinel.title');

  return createPortal(
    <div
      className="vlm-quickfile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="vlm-mcp-panel vlm-auto-panel">
        <header className="vlm-mcp-head">
          <Radar size={13} strokeWidth={1.8} aria-hidden />
          <span className="flex-1">{history ? tt('sentinel.historyTitle') : title}</span>
          {!runner && (
            <button
              type="button"
              className="vlm-mcp-icon-btn"
              aria-pressed={history !== null}
              title={tt('sentinel.history')}
              aria-label={tt('sentinel.history')}
              onClick={() =>
                history
                  ? setHistory(null)
                  : void window.api.sentinel.history().then(setHistory).catch((err: unknown) => toast.error(unwrapIpcError(err)))
              }
            >
              <History size={12} strokeWidth={1.9} aria-hidden />
            </button>
          )}
          <button type="button" className="vlm-mcp-icon-btn" onClick={() => setOpen(false)} title={tt('common.cancel')} aria-label={tt('common.cancel')}>
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </header>
        {history ? (
          history.length === 0 ? (
            <p className="vlm-mcp-empty">{tt('sentinel.historyEmpty')}</p>
          ) : (
            <ul className="vlm-mcp-list">
              {history.map((p) => (
                <li key={p.id} className="vlm-mcp-row">
                  <div className="vlm-mcp-row-head">
                    <span className="vlm-auto-name">
                      <span className="truncate">{p.title}</span>
                    </span>
                    <span className="vlm-sentinel-past-word">{proposalWord(p, tt)}</span>
                  </div>
                  <p className="vlm-auto-hint">
                    {new Date(p.createdAt).toLocaleDateString(locale)}
                    {p.dismissReason ? ` · ${tt(DISMISS_WORD[p.dismissReason])}` : ''}
                    {heldSentence(p, tt) ? ` · ${heldSentence(p, tt)}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )
        ) : (
        <form
          className="vlm-auto-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="vlm-auto-hint">{runner ? tt('sentinel.runnerIntro', { runner }) : tt('sentinel.intro')}</p>

          <label className="vlm-auto-field" htmlFor={`${ids}-goal`}>
            {tt('sentinel.goalLabel')}
          </label>
          <textarea
            id={`${ids}-goal`}
            className="vlm-auto-input vlm-auto-prompt"
            rows={3}
            maxLength={2000}
            value={form.goal}
            placeholder={tt('sentinel.goalPlaceholder')}
            onChange={(e) => patch({ goal: e.target.value })}
            autoFocus
          />
          {!form.goal.trim() && ideas.length > 0 && (
            <div className="vlm-auto-choices" role="group" aria-label={tt('sentinel.ideasLabel')}>
              {ideas.map((idea) => (
                <button key={idea} type="button" className="vlm-auto-choice" onClick={() => patch({ goal: tt(IDEA_KEY[idea]) })}>
                  {tt(IDEA_KEY[idea])}
                </button>
              ))}
            </div>
          )}

          <span className="vlm-auto-field" id={`${ids}-every`}>
            {tt('sentinel.everyLabel')}
          </span>
          <div className="vlm-auto-choices" role="radiogroup" aria-labelledby={`${ids}-every`}>
            {CADENCES.map((c) => (
              <button
                key={c.minutes}
                type="button"
                role="radio"
                aria-checked={form.everyMinutes === c.minutes}
                className={`vlm-auto-choice${form.everyMinutes === c.minutes ? ' is-on' : ''}`}
                onClick={() => patch({ everyMinutes: c.minutes })}
              >
                {tt(c.key)}
              </button>
            ))}
          </div>
          <p className="vlm-auto-hint">{tt('sentinel.everyHint')}</p>

          <span className="vlm-auto-field" id={`${ids}-start`}>
            {tt('sentinel.startLabel')}
          </span>
          <div className="vlm-auto-choices" role="radiogroup" aria-labelledby={`${ids}-start`}>
            {STARTS.map((s) => (
              <button
                key={s.tier}
                type="button"
                role="radio"
                aria-checked={form.start === s.tier}
                className={`vlm-auto-choice${form.start === s.tier ? ' is-on' : ''}`}
                onClick={() => patch({ start: s.tier })}
              >
                {tt(s.key)}
              </button>
            ))}
          </div>
          <p className="vlm-auto-hint">{tt('sentinel.startHint')}</p>

          <span className="vlm-auto-field" id={`${ids}-finish`}>
            {tt('sentinel.finishLabel')}
          </span>
          <div className="vlm-auto-choices" role="radiogroup" aria-labelledby={`${ids}-finish`}>
            {finishes.map((f) => (
              <button
                key={f.tier}
                type="button"
                role="radio"
                aria-checked={form.finish === f.tier}
                className={`vlm-auto-choice${form.finish === f.tier ? ' is-on' : ''}`}
                onClick={() => patch({ finish: f.tier })}
              >
                {tt(f.key)}
              </button>
            ))}
          </div>
          <p className="vlm-auto-hint">{tt(finishHint)}</p>

          <span className="vlm-auto-field" id={`${ids}-looks`}>
            {tt('sentinel.looksLabel')}
          </span>
          <div className="vlm-auto-choices" role="group" aria-labelledby={`${ids}-looks`}>
            {LOOKABLE.map((l) => {
              const on = form.looksAt.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  className={`vlm-auto-choice${on ? ' is-on' : ''}`}
                  onClick={() => patch({ looksAt: on ? form.looksAt.filter((x) => x !== l.id) : [...form.looksAt, l.id] })}
                >
                  {tt(l.key)}
                </button>
              );
            })}
          </div>
          <p className="vlm-auto-hint">{tt('sentinel.looksHint')}</p>

          <label className="vlm-auto-field" htmlFor={`${ids}-never`}>
            {tt('sentinel.neverLabel')}
          </label>
          <textarea
            id={`${ids}-never`}
            className="vlm-auto-input"
            rows={2}
            value={neverText}
            placeholder="db/migrations/**&#10;.env"
            onChange={(e) => {
              setNeverText(e.target.value);
              setError(null);
            }}
          />
          <p className="vlm-auto-hint">{tt('sentinel.neverHint')}</p>

          <label className="vlm-auto-inline">
            <input type="checkbox" checked={form.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
            <span>{tt('sentinel.enabled')}</span>
          </label>

          {error && (
            <p className="vlm-mcp-error vlm-auto-form-error" role="alert">
              {error}
            </p>
          )}
          <div className="vlm-auto-form-actions">
            <button type="button" className="vlm-auto-btn" onClick={() => setOpen(false)}>
              {tt('common.cancel')}
            </button>
            <button type="submit" className="vlm-auto-btn is-primary" disabled={saving}>
              {saving && <Loader2 size={12} className="animate-spin" aria-hidden />}
              {tt('sentinel.save')}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>,
    document.body
  );
}
