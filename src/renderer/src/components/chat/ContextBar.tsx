import { useEffect, useRef, useState } from 'react';
import { FolderGit2, GitBranch, Monitor, ChevronDown, Check, FileDiff } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useGit } from '@/stores/git';
import { useLayout } from '@/stores/layout';
import { useProjects } from '@/stores/projects';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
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
  title,
}: {
  icon: typeof GitBranch;
  label: string;
  onClick(): void;
  chevron?: boolean;
  /** Hover text — the scratch pill uses it to show the real path. */
  title?: string;
}) {
  return (
    <button type="button" className="vlm-ctxbar-pill" onClick={onClick} title={title}>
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
  // The agent's scratch folder is somewhere to write, not a project the user
  // picked — naming it after the folder made a session with no project look
  // like a session inside a repository called VellumCode. Say what it is
  // instead; the real path stays in the tooltip.
  const isScratch = useChat((s) => s.workspaceIsScratch);
  const projectName = isScratch
    ? tt('ctxbar.scratch')
    : (projects.find((p) => p.id === activeProjectId)?.name ??
      (workspaceRoot ? workspaceRoot.replace(/\\/g, '/').split('/').filter(Boolean).pop() : null));

  const branch = useGit((s) => s.status?.branch ?? null);
  // A checkout with local edits is refused by the main-side guard. Knowing the
  // count here lets the menu say so BEFORE the click, instead of answering a
  // click with an error for something that was never going to work.
  const dirtyCount = useGit((s) => s.status?.files.length ?? 0);

  const [branchMenu, setBranchMenu] = useState<{ current: string; branches: string[] } | null>(null);
  const [runnerMenu, setRunnerMenu] = useState<string[] | null>(null);
  const [projectMenu, setProjectMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Any click outside closes whichever dropdown is open.
  useEffect(() => {
    if (!branchMenu && !runnerMenu && !projectMenu) return;
    const close = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setBranchMenu(null);
        setRunnerMenu(null);
        setProjectMenu(false);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [branchMenu, runnerMenu, projectMenu]);

  const openFolder = async (): Promise<void> => {
    const chosen = await window.api?.workspace?.openFolder();
    if (chosen) setWorkspaceRoot(chosen);
  };

  // Bind this chat to a known project without leaving the conversation.
  const bindProject = async (root: string | null): Promise<void> => {
    setProjectMenu(false);
    if (!root) return void openFolder();
    const bound = await window.api?.workspace?.openAtPath(root);
    if (bound) setWorkspaceRoot(bound);
  };

  // No workspace: the bar is the door to picking one. It used to open the
  // native folder picker directly, which meant a project the user already has
  // could only be reached from the sidebar — and the welcome screen carried a
  // second "Open a folder" button saying the same thing. Now it lists the
  // known projects first, with the picker as the last entry.
  if (!workspaceRoot) {
    const withRoot = projects.filter((p) => !!p.workspaceRoot);
    return (
      <div ref={wrapRef} className={`vlm-ctxbar ${className ?? ''}`}>
        <div className="relative">
          <Pill
            icon={FolderGit2}
            label={tt('ctxbar.chooseProject')}
            onClick={() => setProjectMenu((o) => !o)}
          />
          {projectMenu && (
            <div className="vlm-ctxbar-menu" role="menu">
              {withRoot.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="menuitem"
                  className="vlm-ctxbar-menu-item"
                  onClick={() => void bindProject(p.workspaceRoot ?? null)}
                >
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="vlm-ctxbar-menu-item"
                onClick={() => void bindProject(null)}
              >
                <span className="min-w-0 flex-1 truncate">{tt('ctxbar.openWorkspace')}…</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const openBranches = async (): Promise<void> => {
    setRunnerMenu(null);
    if (branchMenu) { setBranchMenu(null); return; }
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
        title={workspaceRoot ?? undefined}
        onClick={() => window.dispatchEvent(new CustomEvent('vellum:open-workspace-switcher'))}
      />
      {branch && (
        <div className="relative">
          <Pill icon={GitBranch} label={branch} onClick={() => void openBranches()} />
          {branchMenu && (
            <div className="vlm-ctxbar-menu" role="menu">
              {dirtyCount > 0 && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="vlm-ctxbar-menu-item vlm-ctxbar-menu-note"
                    onClick={openChanges}
                  >
                    <FileDiff size={11} strokeWidth={1.75} aria-hidden />
                    <span className="min-w-0 flex-1">
                      {tt('ctxbar.dirtyBlocks', { count: dirtyCount })}
                    </span>
                  </button>
                  <div className="vlm-ctxbar-menu-sep" role="none" />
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
                    className="vlm-ctxbar-menu-item"
                    disabled={blocked}
                    aria-disabled={blocked || undefined}
                    title={blocked ? tt('ctxbar.dirtyBlocks', { count: dirtyCount }) : undefined}
                    onClick={() => void checkout(b)}
                  >
                    <span className="min-w-0 flex-1 truncate">{b}</span>
                    {isCurrent && <Check size={11} strokeWidth={2} aria-hidden />}
                  </button>
                );
              })}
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
