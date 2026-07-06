import { GitBranch } from 'lucide-react';
import { usePulse } from '@/stores/pulse';
import { t } from '@/i18n';

export function GitCard() {
  const git = usePulse((s) => s.snapshot?.git);

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <GitBranch size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          GIT
        </span>
      </div>

      {/* Body */}
      {!git?.isRepo ? (
        <span className="text-[12px] text-text-tertiary">{t('pulse.notRepo')}</span>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-[14px] font-medium text-text-primary truncate">
            {git.branch || '(detached)'}
          </span>
          <div className="flex items-center gap-2 text-[11.5px]">
            <span style={{ color: git.ahead > 0 ? 'var(--success)' : undefined }}
              className={git.ahead === 0 ? 'text-text-tertiary' : undefined}>
              ↑ {git.ahead}
            </span>
            <span className="text-text-tertiary">·</span>
            <span style={{ color: git.behind > 0 ? 'var(--warning)' : undefined }}
              className={git.behind === 0 ? 'text-text-tertiary' : undefined}>
              ↓ {git.behind}
            </span>
            <span className="text-text-tertiary">·</span>
            <span className={git.dirtyCount > 0 || git.untrackedCount > 0 ? 'text-text-secondary' : 'text-text-tertiary'}>
              {t('pulse.dirtyNew', { dirty: git.dirtyCount, untracked: git.untrackedCount })}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
