import { cn } from '@/lib/cn';

interface RowBase {
  label: string;
  description?: string;
}

interface ToggleVariant extends RowBase {
  variant: 'toggle';
  checked: boolean;
  onChange: (v: boolean) => void;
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
      </div>
      <div className="shrink-0">
        {props.variant === 'toggle' && (
          <Toggle checked={props.checked} onChange={props.onChange} />
        )}
        {props.variant === 'input' && (
          <input
            type={props.type ?? 'text'}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            placeholder={props.placeholder}
            className="h-7 w-40 rounded-md border border-border-faint bg-bg-elevated px-2.5 text-[12px] text-text-primary outline-none focus:border-border-strong"
          />
        )}
        {props.variant === 'select' && (
          <select
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            className="vlm-settings-input h-7 w-44 cursor-pointer text-[12px]"
          >
            {props.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {props.variant === 'button' && (
          <button
            type="button"
            onClick={props.onClick}
            className={cn(
              'inline-flex h-7 items-center rounded-md border px-3 text-[11.5px] transition-colors',
              props.destructive
                ? 'border-border-faint text-text-tertiary hover:border-danger/40 hover:text-danger'
                : 'border-border-faint text-text-tertiary hover:border-border-default hover:text-text-secondary'
            )}
          >
            {props.buttonLabel}
          </button>
        )}
        {props.variant === 'custom' && props.control}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="vlm-toggle"
      data-checked={checked ? 'true' : 'false'}
    >
      <span className="vlm-toggle-thumb" data-checked={checked ? 'true' : 'false'} />
    </button>
  );
}
