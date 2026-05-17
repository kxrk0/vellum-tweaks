import type { ReactNode } from 'react';
import { cn } from '@renderer/lib/cn';

interface Props {
  /** Mono caps tag. Sits above the title with a left hairline. */
  eyebrow?: string;
  title: string;
  /** Optional inline accent rendered as italic gradient before the title. */
  titleAccent?: string;
  subtitle?: string;
  /** Right-aligned actions. */
  actions?: ReactNode;
  /** Compact mode kills bottom margin; useful when a toolbar follows. */
  compact?: boolean;
  /**
   * Hero mode: bumps the display heading to ~48px and drops the first
   * letter of `titleAccent` into a print-grade drop cap. Used by Dashboard.
   */
  hero?: boolean;
}

/**
 * Editorial chapter opener.
 *
 *   ── EYEBROW
 *   Title with maybe an italic accent.
 *   Refined subtitle line.
 */
export function PageHeader({
  eyebrow,
  title,
  titleAccent,
  subtitle,
  actions,
  compact,
  hero
}: Props) {
  const renderAccent = () => {
    if (!titleAccent) return null;
    if (!hero) {
      return (
        <>
          <span className="aurora-text">{titleAccent}</span>{' '}
        </>
      );
    }
    // Hero mode — drop-cap on first character.
    const [first, ...rest] = Array.from(titleAccent);
    return (
      <>
        <span className="vlm-dropcap" aria-hidden>
          {first}
        </span>
        <span className="aurora-text">{rest.join('')}</span>{' '}
      </>
    );
  };

  return (
    <header
      className={cn(
        'vlm-rise vlm-rise-1 flex flex-wrap items-end justify-between gap-6',
        compact ? 'mb-6' : hero ? 'mb-12' : 'mb-9'
      )}
    >
      <div className="min-w-0">
        {eyebrow && (
          <div
            className="flex items-center gap-2.5 text-[10.5px] font-semibold uppercase"
            style={{
              fontFamily: 'var(--font-mono)',
              letterSpacing: '0.32em',
              color: 'var(--gold-soft)'
            }}
          >
            <span aria-hidden className="vlm-rule" />
            {eyebrow}
          </div>
        )}
        <h1
          className={cn(
            'font-display font-semibold leading-[1.05] tracking-[-0.022em] text-text-primary',
            hero ? 'text-[44px] sm:text-[52px]' : 'text-[34px]',
            eyebrow ? 'mt-3' : ''
          )}
        >
          {renderAccent()}
          {title}
        </h1>
        {subtitle && (
          <p
            className={cn(
              'mt-3 leading-[1.65] text-text-secondary',
              hero ? 'max-w-2xl text-[15px]' : 'max-w-2xl text-[14px]'
            )}
          >
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
