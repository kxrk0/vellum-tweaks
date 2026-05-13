import { useState } from 'react';
import { FolderOpen, GitBranch, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';

interface Props {
  onFinish: () => void;
  onBack: () => void;
}

export function WorkspaceStep({ onFinish, onBack }: Props) {
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);

  async function handleOpenFolder() {
    try {
      await (window.api as typeof window.api & { workspace?: { openDialog?: () => Promise<void> } }).workspace?.openDialog?.();
    } catch {
      // openDialog not implemented — graceful skip
    }
    onFinish();
  }

  async function handleClone() {
    const url = cloneUrl.trim();
    if (!url) return;
    setCloning(true);
    setCloneError(null);
    try {
      const api = window.api as typeof window.api & { workspace?: { clone?: (u: string) => Promise<void> } };
      if (api.workspace?.clone) {
        await api.workspace.clone(url);
      }
      onFinish();
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : 'Clone failed');
      setCloning(false);
    }
  }

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">Open a workspace</h2>
        <p className="vlm-onboarding-step-subtitle">
          Start with a local folder, a git repo, or dive in empty-handed.
        </p>
      </div>

      <div className="flex flex-col gap-3 mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {/* Open folder */}
        <button
          type="button"
          onClick={handleOpenFolder}
          className={cn(
            'vlm-onboarding-card flex items-center gap-4 text-left group'
          )}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-faint bg-bg-base group-hover:border-border-strong transition-colors">
            <FolderOpen className="h-4 w-4 text-text-secondary" />
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] font-medium text-text-primary">Open Folder</span>
            <span className="text-[11.5px] text-text-tertiary">Browse your filesystem for a project directory</span>
          </div>
          <ArrowRight className="ml-auto h-4 w-4 text-text-muted opacity-0 group-hover:opacity-100 transition-opacity" />
        </button>

        {/* Clone repo */}
        <div className="vlm-onboarding-card flex flex-col gap-3">
          <div className="flex items-center gap-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-faint bg-bg-base">
              <GitBranch className="h-4 w-4 text-text-secondary" />
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[13px] font-medium text-text-primary">Clone Repo</span>
              <span className="text-[11.5px] text-text-tertiary">Clone a remote git repository</span>
            </div>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
              placeholder="https://github.com/owner/repo.git"
              className="flex-1 h-8 rounded border border-border bg-bg-base px-2.5 text-[12px] text-text-primary outline-none focus:border-border-strong transition-colors placeholder:text-text-muted"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleClone();
              }}
            />
            <button
              type="button"
              onClick={() => void handleClone()}
              disabled={!cloneUrl.trim() || cloning}
              className="vlm-cta h-8 px-4 text-[12px]"
            >
              {cloning ? 'Cloning…' : 'Clone'}
            </button>
          </div>
          {cloneError !== null && (
            <p className="text-[11.5px] text-danger">{cloneError}</p>
          )}
        </div>

        {/* Skip */}
        <button
          type="button"
          onClick={onFinish}
          className="text-center text-[12px] text-text-muted hover:text-text-tertiary transition-colors py-2"
        >
          Skip for now
        </button>
      </div>

      <div className="flex items-center justify-between mt-auto pt-4 animate-rise" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          Back
        </button>
        <div />
      </div>
    </div>
  );
}
