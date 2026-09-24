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

/** The list is for picking, not browsing: past this many, the filter is the
 *  way in. */
const MAX_SHOWN = 60;

/** `owner/name` → `['owner', 'name']`; a bare name has no owner. */
function splitRepo(nameWithOwner: string): [string, string] {
  const slash = nameWithOwner.indexOf('/');
  return slash < 0 ? ['', nameWithOwner] : [nameWithOwner.slice(0, slash), nameWithOwner.slice(slash + 1)];
}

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

  const needle = query.trim().toLowerCase();
  // The filter reads the description too: "the netflix one" is how people
  // remember a repository they have not opened in months.
  const shown = repos
    .filter((r) =>
      needle
        ? r.nameWithOwner.toLowerCase().includes(needle) || (r.description ?? '').toLowerCase().includes(needle)
        : true
    )
    .slice(0, MAX_SHOWN);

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
            setActiveIndex((i) => Math.min(i + 1, shown.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const repo = shown[activeIndex];
            if (repo && !busy) void clone(repo);
          }
        }}
      >
        <div className="vlm-quickfile-head">
          <Github aria-hidden />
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
              aria-label={tt('git.clone.search')}
            />
            {loading ? (
              <div className="vlm-quickfile-status">
                <Loader2 className="animate-spin" aria-hidden />
                {tt('git.clone.loading')}
              </div>
            ) : error ? (
              <div className="vlm-quickfile-error" role="alert">
                {error}
              </div>
            ) : shown.length === 0 ? (
              <div className="vlm-quickfile-empty">{tt('git.clone.empty')}</div>
            ) : (
              <ul className="vlm-quickfile-results" role="listbox" aria-label={tt('git.clone.title')}>
                {shown.map((repo, i) => {
                  const [owner, name] = splitRepo(repo.nameWithOwner);
                  return (
                    <li key={repo.nameWithOwner} role="presentation">
                      <button
                        type="button"
                        role="option"
                        aria-selected={i === activeIndex}
                        data-active={i === activeIndex ? 'true' : undefined}
                        disabled={busy}
                        onMouseEnter={() => setActiveIndex(i)}
                        onClick={() => void clone(repo)}
                        className="vlm-quickfile-row vlm-quickfile-row--stack"
                      >
                        {/* The name holds the first line and never yields to
                            the description: a long description used to take
                            the whole row and leave the repository nameless. */}
                        <span className="vlm-quickfile-line">
                          <span className="vlm-quickfile-name">
                            {owner && <span className="vlm-quickfile-owner">{owner}/</span>}
                            {name}
                          </span>
                          {repo.isPrivate && (
                            <>
                              <Lock className="vlm-quickfile-mark" aria-hidden />
                              <span className="sr-only">{tt('git.private')}</span>
                            </>
                          )}
                        </span>
                        {repo.description && (
                          <span className="vlm-quickfile-path">{repo.description}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="vlm-quickfile-footer">
              <span className="vlm-quickfile-footer-note">
                {busy ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                    {tt('git.clone.cloning')}
                  </span>
                ) : cloneDir ? (
                  tt('git.clone.into', { dir: cloneDir })
                ) : null}
              </span>
              <span className="vlm-quickfile-footer-keys" aria-hidden>
                <kbd>↑↓</kbd>
                <kbd>Enter</kbd>
                <kbd>Esc</kbd>
              </span>
            </div>
          </>
        ) : (
          <div className="vlm-quickfile-form">
            <input
              ref={inputRef}
              className="vlm-quickfile-field"
              placeholder={tt('git.repoName')}
              aria-label={tt('git.repoName')}
              value={publishName}
              onChange={(e) => setPublishName(e.target.value)}
              spellCheck={false}
            />
            <label className="vlm-quickfile-check">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              {tt('git.private')}
            </label>
            {error && (
              <p className="vlm-quickfile-error p-0" role="alert">
                {error}
              </p>
            )}
            <div className="vlm-quickfile-actions">
              <button type="button" className="vlm-quickfile-btn" onClick={close} disabled={busy}>
                {tt('git.cancel')}
              </button>
              <button
                type="button"
                className="vlm-quickfile-btn vlm-quickfile-btn--primary"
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
