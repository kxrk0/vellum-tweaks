import { useState } from 'react';
import { Info, Loader2 } from 'lucide-react';
import { Switch } from './ui/Switch';
import { RiskBadge } from './ui/Badge';
import { HintTip } from './ui/Tooltip';
import type { TweakState } from '@renderer/stores/tweaks';

interface Props {
  state: TweakState;
  onToggle: (next: boolean) => void | Promise<void>;
  disabled?: boolean;
  disabledReason?: string;
}

export function TweakRow({ state, onToggle, disabled, disabledReason }: Props) {
  const [busy, setBusy] = useState(false);
  const checked = state.applied;

  const handle = async (next: boolean) => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await onToggle(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-bg-elevated"
      style={{ borderTop: '1px solid var(--border-subtle)' }}
    >
      <div className="flex min-w-0 items-center gap-3">
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin text-text-tertiary" />
        ) : (
          <Switch
            checked={checked}
            onCheckedChange={handle}
            disabled={disabled || busy}
            aria-label={state.name}
          />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-text-primary">{state.name}</span>
            <RiskBadge risk={state.risk} />
            {disabled && disabledReason && (
              <span className="text-[11px] text-text-tertiary">· {disabledReason}</span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-text-secondary">{state.description}</p>
        </div>
      </div>
      <HintTip content={state.description}>
        <button
          aria-label="Detay"
          className="text-text-tertiary hover:text-text-primary"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </HintTip>
    </div>
  );
}
