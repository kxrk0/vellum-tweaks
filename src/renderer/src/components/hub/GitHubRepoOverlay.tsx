import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Github, Lock, Loader2 } from 'lucide-react';
import type { GhRepoSummary } from '@shared/types';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { useGitConnection } from '@/stores/git-connection';
import { unwrapIpcError } from '@/lib/ipc-error';
import { toast } from '@/lib/toast';
import { useT } from '@/i18n';

type Mode = 'clone' | 'publish' | null;

/**
 * GitHubRepoOverlay — the two ways a repository and a GitHub account meet:
 * cloning one down, and publishing the open folder up.
 *
 * Both are one dialog because they are the same decision seen from either
 * side, and because a machine that can do neither (no gh, not signed in) gets
 * ONE place that says so instead of two dead buttons in two menus.
 */
export function GitHubRepoOverlay() {
  const tt = useT();
  const [mode, setMode] = useState<Mode>(null);
  const [repos, setRepos] = useState<GhRepoSummary[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [publishName, setPublishName] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const workspaceRoot = useChat((s) => s.workspaceRoot);

  const close = useCallback(() => {
    setMode(null);
    setQuery('');
    setError(null);
    setActiveIndex(0);
  }, []);

  useEffect(() => {
    const openClone = (): void => {
      setMode('clone');
      setLoading(true);
      setError(null);
      window.api.github
        .listRepos(100)
        .then((list) => {
          setRepos(list);
          setLoading(false);
        })
        .catch((err) => {
          // The failure IS the answer here: not signed in, no gh, no network.
          setError(unwrapIpcError(err));
          setLoading(false);
        });
    };
    const openPublish = (): void => {
      setMode('publish');
      setError(null);
      setPublishName(workspaceRoot ? (workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? '') : '');
    };
    window.addEventListener('vlm:clone-repo', openClone);
    window.addEventListener('vlm:publish-repo', openPublish);
    return () => {
      window.removeEventListener('vlm:clone-repo', openClone);
      window.removeEventListener('vlm:publish-repo', openPublish);
    };
  }, [workspaceRoot]);

  useEffect(() => {
    if (mode) inputRef.current?.focus();
  }, [mode]);

  const filtered = repos.filter((r) =>
    query.trim() ? r.nameWithOwner.toLowerCase().includes(query.trim().toLowerCase()) : true
  );

  // Where a clone lands. `github:default-clone-dir` has answered this since
  // it was written and nothing asked: `clone()` takes a name and main picks
  // the folder, so the repo arrived somewhere the user was never told.
  const [cloneDir, setCloneDir] = useState<string | null>(null);
  useEffect(() => {
    void window.api.github
      .defaultCloneDir()
      .then(setCloneDir)
      .catch(() => setCloneDir(null));
  }, []);

  const clone = useCallback(
    async (repo: GhRepoSummary) => {
      setBusy(true);
      setError(null);
      try {
        const dir = await window.api.github.clone({ nameWithOwner: repo.nameWithOwner });
        // A cloned repo that is not a project is a folder you have to go find
        // again — registering it here is what makes the clone an arrival.
        const name = repo.nameWithOwner.split('/')[1] ?? repo.nameWithOwner;
        const project = await useProjects.getState().createProject(name, dir);
        await window.api.workspace.openAtPath(dir);
        useChat.getState().setWorkspaceRoot(dir);
        if (project) useProjects.getState().setActiveProjectId(project.id);
        void useGitConnection.getState().refresh(true);
        toast.success(tt('git.cloned', { name: repo.nameWithOwner }));
        close();
      } catch (err) {
        setError(unwrapIpcError(err));
      } finally {
        setBusy(false);
      }
    },
    [close, tt]
  );

  const publish = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const url = await window.api.github.publish({ name: publishName, private: isPrivate });
      void useGitConnection.getState().refresh(true);
      toast.success(url);
      close();
    } catch (err) {
      setError(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  }, [publishName, isPrivate, close]);

  if (!mode) return null;

  return createPortal(
    <div
      className="vlm-quickfile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'clone' ? tt('git.clone.title') : tt('git.publish')}
    >
      <div
        className="vlm-quickfile-panel"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.preventDefault();
            close();
          }
          if (mode !== 'clone') return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const repo = filtered[activeIndex];
            if (repo && !busy) void clone(repo);
          }
        }}
      >
        <div className="flex items-center gap-2 px-3 pt-3 text-[12px] text-text-tertiary">
          <Github className="h-3.5 w-3.5" aria-hidden />
          {mode === 'clone' ? tt('git.clone.title') : tt('git.publish')}
        </div>

        {mode === 'clone' ? (
          <>
            <input
              ref={inputRef}
              className="vlm-quickfile-input"
              type="text"
              placeholder={tt('git.clone.search')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              spellCheck={false}
              autoComplete="off"
            />
            {cloneDir ? (
              <div className="px-3 pb-1 text-[11px] text-text-muted">
                {tt('git.clone.into', { dir: cloneDir })}
              </div>
            ) : null}
            {loading ? (
              <div className="flex items-center gap-2 px-3 py-6 text-[12px] text-text-tertiary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {tt('git.clone.loading')}
              </div>
            ) : error ? (
              <div className="px-3 py-5 text-[12px] leading-relaxed text-warning">{error}</div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-6 text-[12px] text-text-tertiary">{tt('git.clone.empty')}</div>
            ) : (
              <ul className="max-h-[46vh] overflow-y-auto py-1">
                {filtered.slice(0, 60).map((repo, i) => (
                  <li key={repo.nameWithOwner}>
                    <button
                      type="button"
                      data-active={i === activeIndex}
                      disabled={busy}
                      onMouseEnter={() => setActiveIndex(i)}
                      onClick={() => void clone(repo)}
                      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors ${
                        i === activeIndex ? 'bg-bg-elevated' : ''
                      }`}
                    >
                      <span className="truncate text-[12.5px] text-text-primary">
                        {repo.nameWithOwner}
                      </span>
                      {repo.isPrivate && (
                        <Lock className="h-3 w-3 shrink-0 text-text-muted" aria-hidden />
                      )}
                      <span className="ml-auto shrink-0 truncate pl-3 text-[11px] text-text-muted">
                        {repo.description ?? ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {busy && (
              <div className="flex items-center gap-2 border-t border-border-faint px-3 py-2 text-[11.5px] text-text-tertiary">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                {tt('git.clone.cloning')}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-3 p-3">
            <input
              ref={inputRef}
              className="h-8 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={tt('git.repoName')}
              value={publishName}
              onChange={(e) => setPublishName(e.target.value)}
              spellCheck={false}
            />
            <label className="flex items-center gap-2 text-[12px] text-text-secondary">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              {tt('git.private')}
            </label>
            {error && <p className="text-[11.5px] leading-relaxed text-warning">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary hover:text-text-secondary"
                onClick={close}
                disabled={busy}
              >
                {tt('git.cancel')}
              </button>
              <button
                type="button"
                className="vlm-cta h-7 px-3 text-[11.5px] disabled:opacity-40"
                onClick={() => void publish()}
                disabled={busy || publishName.trim().length === 0}
              >
                {busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                {tt('git.publish')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
