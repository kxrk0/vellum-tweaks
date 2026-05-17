import { cn } from '@renderer/lib/cn';

export interface Subcategory {
  id: string;
  label: string;
}

interface Props {
  subcategories: Subcategory[];
  active: string;
  onChange: (id: string) => void;
  /** Per-subcategory counts shown as muted superscript next to label. */
  counts?: Record<string, number>;
}

/**
 * Top tab strip for tweak pages. The first tab is always "Tümü"; per-page
 * subcategories follow in order. Active tab gets a gradient underline that
 * grows from center on activation; inactive tabs sit muted.
 */
export function TweakSubtabs({ subcategories, active, onChange, counts }: Props) {
  const ALL = { id: 'all', label: 'Tümü' };
  const all: Subcategory[] = [ALL, ...subcategories];

  return (
    <nav
      className="vlm-spread-in vlm-spread-in-1 mb-5 flex items-center gap-1 border-b"
      style={{ borderColor: 'var(--border-subtle)' }}
      role="tablist"
    >
      {all.map((tab) => {
        const isActive = active === tab.id;
        const count = counts?.[tab.id];
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={cn(
              'group relative flex h-10 items-center gap-1.5 px-4 font-mono text-[11px] font-bold uppercase tracking-[0.18em] transition-colors',
              isActive
                ? 'text-text-primary'
                : 'text-text-tertiary hover:text-text-secondary'
            )}
          >
            <span>{tab.label}</span>
            {typeof count === 'number' && (
              <span
                className={cn(
                  'rounded-md px-1 py-0.5 text-[9px] tracking-[0.1em]',
                  isActive ? 'text-[var(--gold-soft)]' : 'text-text-muted'
                )}
              >
                {count}
              </span>
            )}
            {isActive && (
              <span
                aria-hidden
                className="vlm-rule-grow absolute inset-x-3 -bottom-px h-[2px]"
                style={{
                  background:
                    'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.85), rgba(255, 255, 255, 0.85), transparent)'
                }}
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}
