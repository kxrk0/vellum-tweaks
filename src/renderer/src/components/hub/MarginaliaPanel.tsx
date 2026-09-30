import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import type { BrainBuildEstimate, BrainSectionId, BrainSectionView, BrainStatus, PendingLessons } from '@shared/types';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { peekFile } from '@/lib/file-peek';
import { useT, type TranslationKey } from '@/i18n';

/**
 * MarginaliaPanel — the project brain as something to READ, in the rail
 * beside the changes, the browser and the shell.
 *
 * It lived as a pill in the composer's row: a count and a menu with Build
 * and Refresh. That made the brain a setting of the chat box, when it is a
 * document about the repository — five sections of claims, each drawn from a
 * line of code, which is exactly what a person wants to look at before they
 * trust what the agent "knows". Here each section says in plain words what
 * it is, every claim names the line it came from (a click opens it), and a
 * claim whose line moved says so.
 *
 * Building still states its cost first — it reads the repository and spends
 * a turn of the user's model — as one sentence and a Confirm, not a dialog.
 *
 * The notes are the user's too: a wrong one is removed (asked once, inline),
 * and a pitfall or a decision they know about is written in their own words,
 * optionally pinned to a line so it can say when that line moves.
 */

const SECTION_ORDER: readonly BrainSectionId[] = ['map', 'seams', 'decisions', 'pitfalls', 'symbols'];
const SECTION_TITLE: Partial<Record<BrainSectionId, TranslationKey>> = {
  map: 'marginalia.map',
  seams: 'marginalia.seams',
  decisions: 'marginalia.decisions',
  pitfalls: 'marginalia.pitfalls',
  symbols: 'marginalia.symbols',
};
const SECTION_HINT: Partial<Record<BrainSectionId, TranslationKey>> = {
  map: 'marginalia.mapHint',
  seams: 'marginalia.seamsHint',
  decisions: 'marginalia.decisionsHint',
  pitfalls: 'marginalia.pitfallsHint',
  symbols: 'marginalia.symbolsHint',
};
/** A section this long shows its first claims and a count: symbols runs to thousands. */
const CLAIMS_SHOWN = 40;
/** The two sections a person can add to: what went wrong and why things are so. The rest are drawn from the code. */
const WRITABLE: ReadonlySet<BrainSectionId> = new Set(['pitfalls', 'decisions']);
const ANCHOR_SHAPE = /^(.+):(\d+)$/;

/** "src/a.ts:12" → the anchor; blank → none; anything else → null (the form says how to write it). */
export function parseNoteAnchor(raw: string): { path: string; line: number } | undefined | null {
  const clean = raw.trim();
  if (!clean) return undefined;
  const m = ANCHOR_SHAPE.exec(clean);
  if (!m) return null;
  const line = Number(m[2]);
  return line >= 1 ? { path: m[1]!.trim(), line } : null;
}

type Draft = { section: BrainSectionId; text: string; at: string; error: string | null };

type Phase = { kind: 'idle' } | { kind: 'confirming'; estimate: BrainBuildEstimate } | { kind: 'working' };

export function MarginaliaPanel(): ReactElement {
  const tt = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const isRepo = useGitConnection((s) => s.loaded && (s.connection?.isRepo ?? false));
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [sections, setSections] = useState<BrainSectionView[]>([]);
  const [lessons, setLessons] = useState<PendingLessons[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [open, setOpen] = useState<Partial<Record<BrainSectionId, boolean>>>({ map: true, pitfalls: true });
  const [failure, setFailure] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<{ section: BrainSectionId; text: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const [s, read, pending] = await Promise.all([window.api.brain.status(), window.api.brain.read(), window.api.brain.pendingLessons()]);
      setStatus(s);
      setSections(read);
      setLessons(pending);
      setFailure(null);
    } catch (err) {
      setFailure(unwrapIpcError(err));
    }
  }, []);

  useEffect(() => {
    if (!workspaceRoot || !isRepo) return;
    void load();
    const offChanged = window.api.brain.onChanged(() => void load());
    const offLessons = window.api.brain.onLessonsChanged(() => void load());
    return () => {
      offChanged();
      offLessons();
    };
  }, [workspaceRoot, isRepo, load]);

  const askToBuild = async (): Promise<void> => {
    try {
      setPhase({ kind: 'confirming', estimate: await window.api.brain.estimate() });
    } catch (err) {
      toast.error(tt('brain.failed', { error: unwrapIpcError(err) }));
    }
  };

  const run = async (what: 'build' | 'refresh'): Promise<void> => {
    setPhase({ kind: 'working' });
    try {
      if (what === 'build') {
        const report = await window.api.brain.build();
        toast.success(report.deterministicOnly ? tt('brain.builtMapOnly') : tt('brain.built', { kept: report.kept, offered: report.offered }));
      } else {
        const r = await window.api.brain.refresh();
        toast.info(tt('brain.refreshed', { reanchored: r.reanchored, stale: r.stale }));
      }
    } catch (err) {
      toast.error(tt('brain.failed', { error: unwrapIpcError(err) }));
    } finally {
      setPhase({ kind: 'idle' });
      await load();
    }
  };

  const remove = async (section: BrainSectionId, text: string): Promise<void> => {
    setRemoving(null);
    try {
      if (await window.api.brain.removeClaim(section, text)) toast.info(tt('marginalia.removed'));
    } catch (err) {
      toast.error(tt('brain.failed', { error: unwrapIpcError(err) }));
    }
    await load();
  };

  const saveNote = async (d: Draft): Promise<void> => {
    const at = parseNoteAnchor(d.at);
    if (at === null) {
      setDraft({ ...d, error: tt('marginalia.anchorShape') });
      return;
    }
    try {
      await window.api.brain.addNote(d.section as 'pitfalls' | 'decisions', d.text, at);
      setDraft(null);
      toast.success(tt('marginalia.noteAdded'));
    } catch (err) {
      setDraft({ ...d, error: unwrapIpcError(err) });
      return;
    }
    await load();
  };

  if (!workspaceRoot || !isRepo) {
    return (
      <div className="vlm-marginalia">
        <p className="vlm-marginalia-note">{tt('marginalia.needsRepo')}</p>
      </div>
    );
  }

  const confirmLine = (estimate: BrainBuildEstimate): string =>
    estimate.deterministicOnly
      ? tt('brain.confirmNoModel', { files: estimate.files })
      : estimate.targets.length === 0
        ? tt('brain.confirmMapOnly', { files: estimate.files })
        : tt('brain.confirm', { files: estimate.targets.length, tokens: estimate.approxInputTokens, model: estimate.model ?? '' });

  const claims = status?.sections.reduce((n, s) => n + s.claims, 0) ?? 0;
  const needle = query.trim().toLowerCase();
  const matches = (c: BrainSectionView['claims'][number]): boolean =>
    !needle || c.text.toLowerCase().includes(needle) || (c.path?.toLowerCase().includes(needle) ?? false);
  const ordered = SECTION_ORDER.flatMap((id) => sections.filter((s) => s.section === id))
    .map((s) => ({ ...s, shown: s.claims.filter(matches) }))
    .filter((s) => !needle || s.shown.length > 0);

  return (
    <div className="vlm-marginalia">
      <p className="vlm-marginalia-note">{tt('marginalia.intro')}</p>

      {failure && (
        <p className="vlm-marginalia-note is-failure" role="alert">
          {failure}
        </p>
      )}

      <div className="vlm-marginalia-bar">
        {status?.exists ? (
          <span className="vlm-marginalia-count">
            {tt('brain.summary', { claims })}
            {status.staleTotal > 0 && ` · ${tt('brain.stale', { count: status.staleTotal })}`}
          </span>
        ) : (
          <span className="vlm-marginalia-count">{tt('brain.none')}</span>
        )}
        {phase.kind === 'working' ? (
          <span className="vlm-marginalia-count">
            <Loader2 size={11} className="animate-spin" aria-hidden /> {tt('brain.building')}
          </span>
        ) : phase.kind === 'confirming' ? (
          phase.estimate.files === 0 ? (
            <span className="vlm-marginalia-count">{tt('brain.nothingToRead')}</span>
          ) : (
            <span className="vlm-marginalia-confirm">
              <span>{confirmLine(phase.estimate)}</span>
              <button type="button" className="vlm-sentinel-btn is-primary" onClick={() => void run('build')}>
                {tt('marginalia.confirm')}
              </button>
              <button type="button" className="vlm-sentinel-btn" onClick={() => setPhase({ kind: 'idle' })}>
                {tt('common.cancel')}
              </button>
            </span>
          )
        ) : (
          <span className="vlm-marginalia-actions">
            {status?.exists && (
              <button type="button" className="vlm-sentinel-btn" onClick={() => void run('refresh')}>
                {tt('brain.refresh')}
              </button>
            )}
            <button type="button" className={`vlm-sentinel-btn${status?.exists ? '' : ' is-primary'}`} onClick={() => void askToBuild()}>
              {status?.exists ? tt('brain.rebuild') : tt('brain.build')}
            </button>
          </span>
        )}
      </div>

      {claims > 0 && (
        <input
          type="search"
          className="vlm-marginalia-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tt('marginalia.search')}
          aria-label={tt('marginalia.search')}
        />
      )}
      {needle && ordered.length === 0 && <p className="vlm-marginalia-note">{tt('marginalia.noMatch', { query: query.trim() })}</p>}

      {lessons.length > 0 && (
        <div className="vlm-marginalia-lessons">
          <p className="vlm-marginalia-note">{tt('marginalia.lessons', { count: lessons.reduce((n, l) => n + l.lessons.length, 0) })}</p>
          {lessons.map((l) => (
            <button
              key={l.taskId}
              type="button"
              className="vlm-sentinel-link"
              onClick={() => window.dispatchEvent(new CustomEvent('vlm:open-lessons', { detail: { taskId: l.taskId } }))}
            >
              {l.title}
            </button>
          ))}
        </div>
      )}

      {ordered.map((s) => {
        const title = SECTION_TITLE[s.section];
        const hint = SECTION_HINT[s.section];
        const isOpen = needle ? true : open[s.section] === true;
        const stale = s.claims.filter((c) => c.stale).length;
        return (
          <section key={s.section} className="vlm-marginalia-section">
            <button
              type="button"
              className="vlm-marginalia-head"
              aria-expanded={isOpen}
              onClick={() => setOpen((o) => ({ ...o, [s.section]: !isOpen }))}
            >
              <ChevronRight size={12} className={`shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden />
              <span className="vlm-marginalia-title">{title ? tt(title) : s.section}</span>
              <span className="vlm-marginalia-count">
                {needle ? `${s.shown.length}/${s.claims.length}` : s.claims.length}
                {stale > 0 && ` · ${tt('brain.stale', { count: stale })}`}
              </span>
            </button>
            {isOpen && (
              <>
                {hint && <p className="vlm-marginalia-note is-inset">{tt(hint)}</p>}
                {s.claims.length === 0 && s.note && <p className="vlm-marginalia-note is-inset">{s.note}</p>}
                <ul className="vlm-marginalia-claims">
                  {s.shown.slice(0, CLAIMS_SHOWN).map((c, i) => {
                    const asking = removing?.section === s.section && removing.text === c.text;
                    return (
                      <li key={i} className={`vlm-marginalia-claim${c.stale ? ' is-stale' : ''}`}>
                        <span>{c.text}</span>
                        <span className="vlm-marginalia-claim-foot">
                          {c.path && (
                            <button type="button" className="vlm-marginalia-anchor" onClick={() => peekFile(c.path!, c.line ?? undefined)}>
                              {c.line ? `${c.path}:${c.line}` : c.path}
                            </button>
                          )}
                          {c.stale && <span className="vlm-marginalia-moved">{tt('marginalia.moved')}</span>}
                          {asking ? (
                            <span className="vlm-marginalia-confirm">
                              <span>{tt('marginalia.removeAsk')}</span>
                              <button type="button" className="vlm-sentinel-link" onClick={() => void remove(s.section, c.text)}>
                                {tt('marginalia.remove')}
                              </button>
                              <button type="button" className="vlm-sentinel-link" onClick={() => setRemoving(null)}>
                                {tt('common.cancel')}
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="vlm-marginalia-remove"
                              onClick={() => setRemoving({ section: s.section, text: c.text })}
                            >
                              {tt('marginalia.remove')}
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {s.shown.length > CLAIMS_SHOWN && (
                  <p className="vlm-marginalia-note">{tt('marginalia.more', { count: s.shown.length - CLAIMS_SHOWN })}</p>
                )}
                {WRITABLE.has(s.section) &&
                  (draft?.section === s.section ? (
                    <form
                      className="vlm-marginalia-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveNote(draft);
                      }}
                    >
                      <textarea
                        className="vlm-marginalia-input"
                        rows={3}
                        autoFocus
                        value={draft.text}
                        aria-label={tt('marginalia.noteText')}
                        placeholder={tt(s.section === 'pitfalls' ? 'marginalia.pitfallPlaceholder' : 'marginalia.decisionPlaceholder')}
                        onChange={(e) => setDraft({ ...draft, text: e.target.value, error: null })}
                      />
                      <input
                        className="vlm-marginalia-input"
                        value={draft.at}
                        aria-label={tt('marginalia.noteAnchor')}
                        placeholder={tt('marginalia.noteAnchor')}
                        onChange={(e) => setDraft({ ...draft, at: e.target.value, error: null })}
                      />
                      {draft.error && (
                        <p className="vlm-marginalia-note is-failure" role="alert">
                          {draft.error}
                        </p>
                      )}
                      <span className="vlm-marginalia-actions">
                        <button type="submit" className="vlm-sentinel-btn is-primary" disabled={!draft.text.trim()}>
                          {tt('marginalia.saveNote')}
                        </button>
                        <button type="button" className="vlm-sentinel-btn" onClick={() => setDraft(null)}>
                          {tt('common.cancel')}
                        </button>
                      </span>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="vlm-sentinel-link vlm-marginalia-add"
                      onClick={() => setDraft({ section: s.section, text: '', at: '', error: null })}
                    >
                      {tt(s.section === 'pitfalls' ? 'marginalia.addPitfall' : 'marginalia.addDecision')}
                    </button>
                  ))}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
