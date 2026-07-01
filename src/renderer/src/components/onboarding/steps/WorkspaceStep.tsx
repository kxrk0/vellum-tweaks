import { FolderOpen, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';

interface Props {
  onFinish: () => void;
  onBack: () => void;
}

export function WorkspaceStep({ onFinish, onBack }: Props) {
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);

  async function handleOpenFolder(): Promise<void> {
    // openFolder opens the OS dialog AND sets the root in the main process;
    // we just mirror it into the renderer store so the App effect registers
    // the project + the pill updates. Cancelling keeps the user on this step.
    const chosen = await window.api?.workspace?.openFolder();
    if (!chosen) return;
    setWorkspaceRoot(chosen);
    onFinish();
  }

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">Open a workspace</h2>
        <p className="vlm-onboarding-step-subtitle">
          Point Vellum at a local project folder — the agent reads and edits it
          directly. You can also start empty and pick a folder anytime from the
          pill under the composer.
        </p>
      </div>

      <div className="flex flex-col gap-3 mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {/* Open folder */}
        <button
          type="button"
          onClick={() => void handleOpenFolder()}
          className={cn('vlm-onboarding-card flex items-center gap-4 text-left group')}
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
