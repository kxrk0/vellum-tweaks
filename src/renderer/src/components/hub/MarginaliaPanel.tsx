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
  const ordered = SECTION_ORDER.flatMap((id) => sections.filter((s) => s.section === id));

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
        const isOpen = open[s.section] === true;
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
                {s.claims.length}
                {stale > 0 && ` · ${tt('brain.stale', { count: stale })}`}
              </span>
            </button>
            {isOpen && (
              <>
                {hint && <p className="vlm-marginalia-note">{tt(hint)}</p>}
                {s.claims.length === 0 && s.note && <p className="vlm-marginalia-note">{s.note}</p>}
                <ul className="vlm-marginalia-claims">
                  {s.claims.slice(0, CLAIMS_SHOWN).map((c, i) => (
                    <li key={i} className={`vlm-marginalia-claim${c.stale ? ' is-stale' : ''}`}>
                      <span>{c.text}</span>
                      {c.path && (
                        <button type="button" className="vlm-marginalia-anchor" onClick={() => peekFile(c.path!, c.line ?? undefined)}>
                          {c.line ? `${c.path}:${c.line}` : c.path}
                        </button>
                      )}
                      {c.stale && <span className="vlm-marginalia-moved">{tt('marginalia.moved')}</span>}
                    </li>
                  ))}
                </ul>
                {s.claims.length > CLAIMS_SHOWN && (
                  <p className="vlm-marginalia-note">{tt('marginalia.more', { count: s.claims.length - CLAIMS_SHOWN })}</p>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
