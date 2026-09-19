import { cn } from '@/lib/cn';
import { Select } from '@/components/Select';
import type { OrgPolicyLock } from '@shared/types';

interface RowBase {
  label: string;
  description?: string;
}

interface ToggleVariant extends RowBase {
  variant: 'toggle';
  checked: boolean;
  onChange: (v: boolean) => void;
  /** An org policy forcing this field, from `useOrgLock`. */
  lock?: OrgPolicyLock | null;
}

interface InputVariant extends RowBase {
  variant: 'input';
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}

interface SelectVariant extends RowBase {
  variant: 'select';
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}

interface ButtonVariant extends RowBase {
  variant: 'button';
  buttonLabel: string;
  onClick: () => void;
  destructive?: boolean;
}

interface CustomVariant extends RowBase {
  variant: 'custom';
  control: React.ReactNode;
}

export type SettingsRowProps =
  | ToggleVariant
  | InputVariant
  | SelectVariant
  | ButtonVariant
  | CustomVariant;

export function SettingsRow(props: SettingsRowProps) {
  return (
    <div className="vlm-settings-row">
      <div className="min-w-0 flex-1 pr-6">
        <div className="vlm-settings-row-label">{props.label}</div>
        {props.description && (
          <div className="vlm-settings-row-desc">{props.description}</div>
        )}
        {props.variant === 'toggle' && props.lock && (
          <div className="vlm-settings-row-desc mt-1 text-[var(--warning)]">
            {props.lock.reason}
            {props.lock.contact ? ` — ${props.lock.contact}` : ''}
          </div>
        )}
      </div>
      <div className="shrink-0">
        {props.variant === 'toggle' && (
          <Toggle checked={props.checked} onChange={props.onChange} lock={props.lock} />
        )}
        {props.variant === 'input' && (
          <input
            type={props.type ?? 'text'}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            placeholder={props.placeholder}
            className="vlm-settings-input w-44"
          />
        )}
        {props.variant === 'select' && (
          <Select value={props.value} onChange={props.onChange} options={props.options} className="min-w-[176px]" />
        )}
        {props.variant === 'button' && (
          <button
            type="button"
            onClick={props.onClick}
            className={cn('vlm-settings-btn', props.destructive && 'is-danger')}
          >
            {props.buttonLabel}
          </button>
        )}
        {props.variant === 'custom' && props.control}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  lock,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** Set when an org policy forces this field. See `useOrgLock`. */
  lock?: OrgPolicyLock | null;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      // Disabled, not merely unresponsive: main enforces the policy either
      // way, so a click that saves a setting which cannot take effect is a
      // control that moves and comes back with no explanation. `disabled`
      // is the whole guard — a second check inside onClick changed no
      // outcome, by mutation, and a line that changes nothing is decoration.
      disabled={!!lock}
      title={lock?.reason}
      onClick={() => onChange(!checked)}
      className="vlm-toggle"
      data-checked={checked ? 'true' : 'false'}
      data-locked={lock ? 'true' : undefined}
    >
      <span className="vlm-toggle-thumb" data-checked={checked ? 'true' : 'false'} />
    </button>
  );
}
