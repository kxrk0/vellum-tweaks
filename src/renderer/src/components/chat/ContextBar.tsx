import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { GitBranch, Monitor, ChevronDown, Check, FileDiff } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useGit } from '@/stores/git';
import { useLayout } from '@/stores/layout';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';
import { anchoredMenuStyle } from '@/lib/open-direction';
import { BrainPill } from './BrainPill';

/**
 * ContextBar — the quiet row under the composer: `⎇ main · Local ⌄`.
 *
 * It reports where the work is happening; it does not choose it. The project
 * switch that used to lead this row was removed on 2026-09-11 (user call):
 * binding a project happens in the sidebar's Repositories section and nowhere
 * else. What is left says nothing at all until a folder is bound — the branch,
 * or "No Git" once a poll has come back for a folder that has no repository,
 * and the runner switch when any runner is configured.
 *
 * Both remaining pills are live: branch lists local branches and checks out
 * (the main-side dirty-tree guard answers with a readable error), Local lists
 * configured remote runners and pre-fills /remote for one.
 */

const MENU_WIDTH = 200;

function Pill({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof GitBranch;
  label: string;
  onClick(): void;
}) {
  return (
    <button type="button" className="vlm-ctxbar-pill" onClick={onClick}>
      <Icon size={12} strokeWidth={1.75} aria-hidden />
      <span className="vlm-ctxbar-label">{label}</span>
      <ChevronDown size={11} strokeWidth={2} className="opacity-60" aria-hidden />
    </button>
  );
}

export function ContextBar({ className }: { className?: string }) {
  const tt = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const branch = useGit((s) => s.status?.branch ?? null);
  const polled = useGit((s) => s.polled);
  // A checkout with local edits is refused by the main-side guard. Knowing the
  // count here lets the menu say so BEFORE the click, instead of answering a
  // click with an error for something that was never going to work.
  const dirtyCount = useGit((s) => s.status?.files.length ?? 0);

  const [branchMenu, setBranchMenu] = useState<{ current: string; branches: string[] } | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const menuRef = useRef<HTMLDivElement>(null);
  const [runnerMenu, setRunnerMenu] = useState<string[] | null>(null);
  // The Local pill is a switch between runners. With none configured it was
  // a menu that said "no runners" — chrome with nothing behind it.
  const [hasRunners, setHasRunners] = useState(false);
  useEffect(() => {
    let cancelled = false;
    window.api?.appSettings
      ?.get()
      .then((settings) => { if (!cancelled) setHasRunners((settings.remoteRunners ?? []).length > 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const wrapRef = useRef<HTMLDivElement>(null);
  const branchRef = useRef<HTMLDivElement>(null);
  const runnerRef = useRef<HTMLDivElement>(null);

  // Any click outside closes whichever dropdown is open.
  useEffect(() => {
    if (!branchMenu && !runnerMenu) return;
    const close = (e: MouseEvent): void => {
      const inside = wrapRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node);
      if (!inside) {
        setBranchMenu(null);
        setRunnerMenu(null);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [branchMenu, runnerMenu]);

  const openBranches = async (): Promise<void> => {
    setRunnerMenu(null);
    if (branchMenu) { setBranchMenu(null); return; }
    setPlace(anchoredMenuStyle(branchRef.current, MENU_WIDTH));
    try {
      setBranchMenu(await window.api.git.branches());
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  /** Open the rail on its Changes tab — where the user commits or discards. */
  const openChanges = (): void => {
    setBranchMenu(null);
    useLayout.getState().setRailTab('git');
    useLayout.getState().setRailOpen(true);
  };

  const checkout = async (name: string): Promise<void> => {
    setBranchMenu(null);
    if (name === branch) return;
    try {
      await window.api.git.checkout(name);
      toast.success(tt('ctxbar.switched', { branch: name }));
      // Refresh ahead of the 5s poller so the pill flips immediately.
      const fresh = await window.api.git.getStatus();
      if (fresh) useGit.getState().setStatus(fresh);
    } catch (err) {
      // The guard's message is written for a person; the IPC wrapper around it
      // is not. Offer the way out rather than only naming the obstacle.
      toast.error(unwrapIpcError(err), { label: tt('review.title'), onClick: openChanges });
    }
  };

  const openRunners = async (): Promise<void> => {
    setBranchMenu(null);
    if (runnerMenu) { setRunnerMenu(null); return; }
    setPlace(anchoredMenuStyle(runnerRef.current, MENU_WIDTH));
    try {
      const settings = await window.api.appSettings.get();
      setRunnerMenu((settings.remoteRunners ?? []).map((r) => r.name));
    } catch {
      setRunnerMenu([]);
    }
  };

  return (
    <div ref={wrapRef} className={`vlm-ctxbar ${className ?? ''}`}>
      {/* The project picker lived here until 2026-09-11 (user call). A project
          is chosen in ONE place — the sidebar's Repositories "+" — so a second
          door under the composer was a second thing to keep in sync, and it
          kept showing "Choose a project" beside a branch it had no business
          naming. The leading "/" went with it: it separated the project from
          the branch, and there is no longer a project on its left. */}
      {workspaceRoot && polled && !branch && (
        <span className="vlm-ctxbar-pill is-static">
          <GitBranch size={12} strokeWidth={1.75} aria-hidden />
          <span className="vlm-ctxbar-label">{tt('ctxbar.noGit')}</span>
        </span>
      )}
      {/* `workspaceRoot &&` is not redundant with the store clearing on a root
          change: it is the guard at the render site, the same shape the two
          elements above already use. A branch belongs to a folder, so with no
          folder bound there is no branch to name. */}
      {workspaceRoot && branch && (
        <div className="relative" ref={branchRef}>
          <Pill icon={GitBranch} label={branch} onClick={() => void openBranches()} />
          {branchMenu && createPortal(
            <div ref={menuRef} className={`vlm-ctxbar-menu${'top' in place ? ' is-down' : ''}`} style={place} role="menu">
              {dirtyCount > 0 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="vlm-ctxbar-menu-note"
                    onClick={openChanges}
                  >
                    <span className="vlm-ctxbar-menu-note-well" aria-hidden>
                      <FileDiff size={12} strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1">
                      {tt('ctxbar.dirtyBlocks', { count: dirtyCount })}
                    </span>
                  </button>
                </>
              )}
              {branchMenu.branches.map((b) => {
                const isCurrent = b === branchMenu.current;
                // Every other branch is unreachable until the tree is clean.
                // Rendering them as normal buttons only to reject the click is
                // what produced the error toast in the first place.
                const blocked = dirtyCount > 0 && !isCurrent;
                return (
                  <button
                    key={b}
                    type="button"
                    role="menuitem"
                    className={`vlm-ctxbar-menu-item${isCurrent ? ' is-current' : ''}`}
                    disabled={blocked}
                    aria-disabled={blocked || undefined}
                    title={blocked ? tt('ctxbar.dirtyBlocks', { count: dirtyCount }) : b}
                    onClick={() => void checkout(b)}
                  >
                    <span className="vlm-ctxbar-menu-name">{b}</span>
                    {isCurrent && (
                      <Check size={12} strokeWidth={2.25} className="shrink-0" aria-hidden />
                    )}
                  </button>
                );
              })}
            </div>,
            document.body
          )}
        </div>
      )}
      <BrainPill />
      {hasRunners && (
      <div className="relative" ref={runnerRef}>
        <Pill icon={Monitor} label={tt('ctxbar.local')} onClick={() => void openRunners()} />
        {runnerMenu && createPortal(
          <div ref={menuRef} className={`vlm-ctxbar-menu${'top' in place ? ' is-down' : ''}`} style={place} role="menu">
            <button
              type="button"
              role="menuitem"
              className="vlm-ctxbar-menu-item is-current"
              onClick={() => setRunnerMenu(null)}
            >
              <span className="vlm-ctxbar-menu-name">{tt('ctxbar.local')}</span>
              <Check size={12} strokeWidth={2.25} className="shrink-0" aria-hidden />
            </button>
            {runnerMenu.map((name) => (
              <button
                key={name}
                type="button"
                role="menuitem"
                className="vlm-ctxbar-menu-item"
                onClick={() => {
                  setRunnerMenu(null);
                  window.dispatchEvent(
                    new CustomEvent('vlm:fill-chat-input', { detail: { text: `/remote ${name} ` } })
                  );
                }}
              >
                <span className="vlm-ctxbar-menu-name">{name}</span>
              </button>
            ))}
            {runnerMenu.length === 0 && (
              <div className="vlm-ctxbar-menu-empty">{tt('ctxbar.noRunners')}</div>
            )}
          </div>,
          document.body
        )}
      </div>
      )}
    </div>
  );
}
