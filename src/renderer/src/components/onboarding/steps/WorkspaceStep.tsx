import { FolderOpen, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { t } from '@/i18n';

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
        <h2 className="vlm-onboarding-step-title">{t('onb.wsTitle')}</h2>
        <p className="vlm-onboarding-step-subtitle">
          {t('onb.wsSubtitle')}
        </p>
      </div>

      <div className="animate-rise mt-6" style={{ animationDelay: '60ms' }}>
        <button
          type="button"
          onClick={() => void handleOpenFolder()}
          className={cn('vlm-onboarding-card group flex w-full items-center gap-3 text-left')}
        >
          <span className="vlm-onboarding-tool-glyph">
            <FolderOpen className="h-[15px] w-[15px]" strokeWidth={1.7} />
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-[12.5px] font-medium text-text-primary">{t('onb.openFolder')}</span>
            <span className="text-[11.5px] text-text-tertiary">{t('onb.openFolderDesc')}</span>
          </span>
          <ArrowRight className="ml-auto h-[15px] w-[15px] text-text-muted opacity-0 transition-opacity group-hover:opacity-100" />
        </button>
      </div>

      {/* Skip is the advance action on the last step, so it sits where every
          other step's advance action sits. It used to be centred under the
          card with Back stranded a row below it — three controls, three
          alignments, one screen. */}
      <div className="animate-rise mt-auto flex items-center justify-between pt-7" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="rounded px-2 py-1 text-[12px] text-text-tertiary transition-colors hover:text-text-primary"
        >
          {t('onb.back')}
        </button>
        <button
          type="button"
          onClick={onFinish}
          className="vlm-cta h-[36px] px-5 text-[13px] font-medium"
        >
          {t('onb.skip')}
        </button>
      </div>
    </div>
  );
}
