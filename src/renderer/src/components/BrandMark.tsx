import { cn } from '@/lib/cn';

interface Props {
  size?: number;
  /** When true, the V slab gets a subtle gradient sweep — used in the
   *  header during streaming to signal "agent is alive". */
  active?: boolean;
  className?: string;
}

/**
 * Vellum V slab — exact same path + matte charcoal slab as the desktop
 * app and web brand mark. Single source of truth for our identity.
 */
export function BrandMark({ size = 28, active = false, className }: Props) {
  const radius = Math.round(size * 0.28);
  return (
    <div
      className={cn('relative shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <div
        className="absolute inset-0"
        style={{
          borderRadius: radius,
          background: 'linear-gradient(155deg, #1c1c1c 0%, #0d0d0d 100%)',
          boxShadow: [
            '0 4px 14px -6px rgba(0,0,0,0.55)',
            'inset 0 0 0 1px rgba(255,255,255,0.06)',
            'inset 0 1px 0 0 rgba(255,255,255,0.08)'
          ].join(', ')
        }}
      />
      <svg
        viewBox="0 0 32 32"
        className="absolute inset-0 m-auto"
        style={{ width: size * 0.6, height: size * 0.6 }}
        fill="none"
        aria-hidden
      >
        <defs>
          <linearGradient id={`vellum-v-${size}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#c4c4c4" />
          </linearGradient>
        </defs>
        <path
          d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z"
          fill={`url(#vellum-v-${size})`}
          className={active ? 'vlm-brand-active' : ''}
        />
      </svg>
    </div>
  );
}
