import { useEffect, useRef, useState } from 'react';
import { GitBranch, ChevronDown, Loader2 } from 'lucide-react';
import { useGit } from '@/stores/git';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';

/**
 * CommitAction — the Agents Window "Create Branch & Commit" button above
 * the conversation composer. Deterministic (no agent turn): generates a
 * Conventional Commit message from the diff, then either creates a
 * checkpoint branch and commits there (default) or commits to the current
 * branch (dropdown alternative). Hidden while the tree is clean.
 */
export function CommitAction() {
  const tt = useT();
  const status = useGit((s) => s.status);
  const dirty = (status?.files.length ?? 0) > 0;
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent): void => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  if (!dirty) return null;

  const run = async (newBranch: boolean): Promise<void> => {
    setMenu(false);
    setBusy(true);
    try {
      // The message generator reads the STAGED diff (and throws on empty).
      // Hunk staging (HS wave): when the user staged a selection, commit
      // exactly that; otherwise stage everything first — same net effect as
      // the old addAll, but the generator now always sees the real payload.
      const staged = (await window.api.git.getStagedDiff()).trim();
      const selective = staged.length > 0;
      if (!selective) await window.api.git.stageAll();
      const message = await window.api.git.generateCommitMessage();
      if (newBranch) {
        const slug = message
          .toLowerCase()
          .replace(/^[a-z]+(\([^)]*\))?:\s*/, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'checkpoint';
        await window.api.git.createBranch({ name: `vellum/${slug}`, checkout: true });
      }
      const { hash, branch } = await window.api.git.commit({ message, addAll: false });
      toast.success(tt('commitAction.done', { hash: hash.slice(0, 7), branch }));
      // Refresh ahead of the 5s poller — the dirty badge and branch pill
      // should settle the moment the commit lands.
      const fresh = await window.api.git.getStatus();
      if (fresh) useGit.getState().setStatus(fresh);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className="vlm-commit-action">
      <button
        type="button"
        className="vlm-commit-action-main"
        disabled={busy}
        onClick={() => void run(true)}
      >
        {busy
          ? <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden />
          : <GitBranch size={12} strokeWidth={1.75} aria-hidden />}
        {tt('commitAction.branchCommit')}
      </button>
      <button
        type="button"
        className="vlm-commit-action-caret"
        disabled={busy}
        aria-label={tt('commitAction.moreAria')}
        onClick={() => setMenu((m) => !m)}
      >
        <ChevronDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {menu && (
        <div className="vlm-ctxbar-menu vlm-commit-action-menu" role="menu">
          <button type="button" role="menuitem" className="vlm-ctxbar-menu-item" onClick={() => void run(false)}>
            {tt('commitAction.commitHere', { branch: status?.branch ?? 'HEAD' })}
          </button>
        </div>
      )}
    </div>
  );
}
