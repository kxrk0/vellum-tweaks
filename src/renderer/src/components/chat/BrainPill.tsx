import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { Brain, ChevronDown } from 'lucide-react';
import type { BrainBuildEstimate, BrainStatus } from '@shared/types';
import { useChat } from '@/stores/chat';
import { useGitConnection } from '@/stores/git-connection';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';
import { anchoredMenuStyle } from '@/lib/open-direction';

/**
 * The project brain, as a pill in the composer's own row.
 *
 * It lived on the welcome screen as one line, which meant it existed only
 * while there was no conversation — the user opened a chat, went looking for
 * the button and there was none (user screenshot, 2026-09-15: "buton nerde").
 * The composer is the one surface on BOTH screens, so the brain sits beside
 * the branch: a property of the bound folder, in the row that reports the
 * bound folder.
 *
 * The confirm step is a menu row rather than a modal. A build reads the
 * repository and spends a turn of the user's own model, so the cost is stated
 * before it is incurred — but it is one sentence of cost, and a dialog for one
 * sentence is a dialog for its own sake.
 *
 * It appears only inside a git repository (user call 2026-09-15). The brain
 * itself no longer needs git — five of the six sections a turn reads are built
 * from the file list — but the product is git-shaped, and a repository is what
 * makes a folder a project worth remembering rather than somewhere a file was
 * put down. Deeper git integration is where this feature is going, so the gate
 * is where it will already be.
 */

const MENU_WIDTH = 248;

type Phase =
  | { kind: 'idle' }
  | { kind: 'confirming'; estimate: BrainBuildEstimate }
  | { kind: 'working' };

export function BrainPill(): ReactElement | null {
  const t = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  // `loaded` is half the gate: before the probe answers, `isRepo` is false for
  // a repository and for a plain folder alike, and a pill that appears a beat
  // after the composer is worse than one that waits.
  const isRepo = useGitConnection((s) => s.loaded && (s.connection?.isRepo ?? false));
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!workspaceRoot || !isRepo) {
      setStatus(null);
      return;
    }
    let live = true;
    void window.api.brain
      .status()
      .then((s) => {
        if (live) setStatus(s);
      })
      .catch(() => {});
    const off = window.api.brain.onChanged((s) => setStatus(s));
    return () => {
      live = false;
      off();
    };
  }, [workspaceRoot, isRepo]);

  // Any click outside closes the card, and switching folders closes it too —
  // the status behind it belongs to the folder that was open when it opened.
  useEffect(() => {
    if (!place) return;
    const close = (e: MouseEvent): void => {
      const inside =
        anchorRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node);
      if (!inside) setPlace(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [place]);
  useEffect(() => setPlace(null), [workspaceRoot]);

  const askToBuild = useCallback(async (): Promise<void> => {
    try {
      setPhase({ kind: 'confirming', estimate: await window.api.brain.estimate() });
    } catch (err) {
      toast.error(t('brain.failed', { error: unwrapIpcError(err) }));
      setPhase({ kind: 'idle' });
    }
  }, [t]);

  const build = useCallback(async (): Promise<void> => {
    setPhase({ kind: 'working' });
    try {
      const report = await window.api.brain.build();
      toast.success(
        report.deterministicOnly
          ? t('brain.builtMapOnly')
          : t('brain.built', { kept: report.kept, offered: report.offered })
      );
    } catch (err) {
      toast.error(t('brain.failed', { error: unwrapIpcError(err) }));
    } finally {
      setPhase({ kind: 'idle' });
      setPlace(null);
    }
  }, [t]);

  const refresh = useCallback(async (): Promise<void> => {
    setPhase({ kind: 'working' });
    try {
      const result = await window.api.brain.refresh();
      toast.info(t('brain.refreshed', { reanchored: result.reanchored, stale: result.stale }));
    } catch (err) {
      toast.error(t('brain.failed', { error: unwrapIpcError(err) }));
    } finally {
      setPhase({ kind: 'idle' });
      setPlace(null);
    }
  }, [t]);

  if (!workspaceRoot || !isRepo || !status) return null;

  const claims = status.sections.reduce((sum, s) => sum + s.claims, 0);
  const toggle = (): void => {
    if (place) {
      setPlace(null);
      return;
    }
    setPhase({ kind: 'idle' });
    setPlace(anchoredMenuStyle(anchorRef.current, MENU_WIDTH));
  };

  const rows = (): ReactElement => {
    if (phase.kind === 'working') {
      return <div className="vlm-ctxbar-menu-empty">{t('brain.building')}</div>;
    }
    if (phase.kind === 'confirming') {
      const { estimate } = phase;
      // Nothing to survey is a state, not an offer. `Reads 0 files · ~0 tokens
      // · Confirm` invited a click that could not do anything, which is what
      // made the button look broken (user screenshot 2026-09-15).
      if (estimate.files === 0) {
        return <div className="vlm-ctxbar-menu-empty">{t('brain.nothingToRead')}</div>;
      }
      return (
        <button type="button" role="menuitem" className="vlm-ctxbar-menu-item" onClick={build}>
          <span className="min-w-0 flex-1">
            {estimate.deterministicOnly
              ? t('brain.confirmNoModel', { files: estimate.files })
              : estimate.targets.length === 0
                ? // The deterministic half still maps the project and indexes
                  // its symbols; it is the MODEL that has nothing to read.
                  t('brain.confirmMapOnly', { files: estimate.files })
                : t('brain.confirm', {
                    files: estimate.targets.length,
                    tokens: estimate.approxInputTokens,
                    model: estimate.model ?? '',
                  })}
          </span>
        </button>
      );
    }
    if (!status.exists) {
      return (
        <>
          <div className="vlm-ctxbar-menu-empty">{t('brain.none')}</div>
          <button
            type="button"
            role="menuitem"
            className="vlm-ctxbar-menu-item"
            onClick={() => void askToBuild()}
          >
            {t('brain.build')}
          </button>
        </>
      );
    }
    return (
      <>
        <div className="vlm-ctxbar-menu-empty">
          {t('brain.summary', { claims })}
          {status.staleTotal > 0 && ` · ${t('brain.stale', { count: status.staleTotal })}`}
        </div>
        <button
          type="button"
          role="menuitem"
          className="vlm-ctxbar-menu-item"
          onClick={() => void refresh()}
        >
          {t('brain.refresh')}
        </button>
        <button
          type="button"
          role="menuitem"
          className="vlm-ctxbar-menu-item"
          onClick={() => void askToBuild()}
        >
          {t('brain.rebuild')}
        </button>
      </>
    );
  };

  return (
    <div className="relative" ref={anchorRef}>
      <button
        type="button"
        className="vlm-ctxbar-pill"
        onClick={toggle}
        title={status.exists ? t('brain.summary', { claims }) : t('brain.none')}
      >
        <Brain size={12} strokeWidth={1.75} aria-hidden />
        <span className="vlm-ctxbar-label">
          {status.exists ? `${t('brain.pill')} · ${claims}` : t('brain.pill')}
        </span>
        {/* A decayed claim is the one thing here a person has to act on, and
            it is a dot rather than a count: the number is in the card, and a
            second number in the pill only competes with the first. */}
        {status.staleTotal > 0 && <span className="vlm-brain-dot" aria-hidden />}
        <ChevronDown size={11} strokeWidth={2} className="opacity-60" aria-hidden />
      </button>
      {place &&
        createPortal(
          <div
            ref={menuRef}
            className={`vlm-ctxbar-menu${'top' in place ? ' is-down' : ''}`}
            style={place}
            role="menu"
          >
            {rows()}
          </div>,
          document.body
        )}
    </div>
  );
}
