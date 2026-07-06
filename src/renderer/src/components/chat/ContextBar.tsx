import { useEffect, useRef, useState } from 'react';
import { FolderGit2, GitBranch, Monitor, ChevronDown, Check } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useGit } from '@/stores/git';
import { useProjects } from '@/stores/projects';
import { toast } from '@/lib/toast';
import { useT } from '@/i18n';

/**
 * ContextBar — the Agents Window breadcrumb: workspace ▾ · branch ▾ ·
 * Local ▾. Sits above the composer on the empty state and under it in a
 * conversation (Cursor's composition). Every pill is live: workspace opens
 * the switcher overlay, branch lists local branches and checks out
 * (main-side dirty-tree guard answers with a readable error), Local lists
 * configured remote runners and pre-fills /remote for one.
 */

function Pill({
  icon: Icon,
  label,
  onClick,
  chevron = true,
}: {
  icon: typeof GitBranch;
  label: string;
  onClick(): void;
  chevron?: boolean;
}) {
  return (
    <button type="button" className="vlm-ctxbar-pill" onClick={onClick}>
      <Icon size={12} strokeWidth={1.75} aria-hidden />
      <span className="vlm-ctxbar-label">{label}</span>
      {chevron && <ChevronDown size={11} strokeWidth={2} className="opacity-60" aria-hidden />}
    </button>
  );
}

export function ContextBar({ className }: { className?: string }) {
  const tt = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const projectName =
    projects.find((p) => p.id === activeProjectId)?.name ??
    (workspaceRoot ? workspaceRoot.replace(/\\/g, '/').split('/').filter(Boolean).pop() : null);

  const branch = useGit((s) => s.status?.branch ?? null);

  const [branchMenu, setBranchMenu] = useState<{ current: string; branches: string[] } | null>(null);
  const [runnerMenu, setRunnerMenu] = useState<string[] | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Any click outside closes whichever dropdown is open.
  useEffect(() => {
    if (!branchMenu && !runnerMenu) return;
    const close = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setBranchMenu(null);
        setRunnerMenu(null);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [branchMenu, runnerMenu]);

  const openFolder = async (): Promise<void> => {
    const chosen = await window.api?.workspace?.openFolder();
    if (chosen) setWorkspaceRoot(chosen);
  };

  // No workspace: the bar still shows — as the door to opening one. A bare
  // chat with no context bar read as a broken install next to a friend's
  // fully-dressed window (user report 2026-07-06). The pill opens the native
  // folder picker directly — the recent-list switcher is useless on a fresh
  // install with nothing recent (user report 2026-07-06).
  if (!workspaceRoot) {
    return (
      <div ref={wrapRef} className={`vlm-ctxbar ${className ?? ''}`}>
        <Pill
          icon={FolderGit2}
          label={tt('ctxbar.openWorkspace')}
          onClick={() => void openFolder()}
        />
      </div>
    );
  }

  const openBranches = async (): Promise<void> => {
    setRunnerMenu(null);
    if (branchMenu) { setBranchMenu(null); return; }
    try {
      setBranchMenu(await window.api.git.branches());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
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
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const openRunners = async (): Promise<void> => {
    setBranchMenu(null);
    if (runnerMenu) { setRunnerMenu(null); return; }
    try {
      const settings = await window.api.appSettings.get();
      setRunnerMenu((settings.remoteRunners ?? []).map((r) => r.name));
    } catch {
      setRunnerMenu([]);
    }
  };

  return (
    <div ref={wrapRef} className={`vlm-ctxbar ${className ?? ''}`}>
      <Pill
        icon={FolderGit2}
        label={projectName ?? '—'}
        onClick={() => window.dispatchEvent(new CustomEvent('vellum:open-workspace-switcher'))}
      />
      {branch && (
        <div className="relative">
          <Pill icon={GitBranch} label={branch} onClick={() => void openBranches()} />
          {branchMenu && (
            <div className="vlm-ctxbar-menu" role="menu">
              {branchMenu.branches.map((b) => (
                <button
                  key={b}
                  type="button"
                  role="menuitem"
                  className="vlm-ctxbar-menu-item"
                  onClick={() => void checkout(b)}
                >
                  <span className="min-w-0 flex-1 truncate">{b}</span>
                  {b === branchMenu.current && <Check size={11} strokeWidth={2} aria-hidden />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="relative">
        <Pill icon={Monitor} label={tt('ctxbar.local')} onClick={() => void openRunners()} />
        {runnerMenu && (
          <div className="vlm-ctxbar-menu" role="menu">
            <button type="button" role="menuitem" className="vlm-ctxbar-menu-item" onClick={() => setRunnerMenu(null)}>
              <span className="min-w-0 flex-1 truncate">{tt('ctxbar.local')}</span>
              <Check size={11} strokeWidth={2} aria-hidden />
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
                <span className="min-w-0 flex-1 truncate">{name}</span>
              </button>
            ))}
            {runnerMenu.length === 0 && (
              <div className="vlm-ctxbar-menu-empty">{tt('ctxbar.noRunners')}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
