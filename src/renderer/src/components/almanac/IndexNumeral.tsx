import { cn } from '@renderer/lib/cn';

interface Props {
  /** Index value, e.g. 4 → "№ 04". 0 renders "№ 00". */
  value: number;
  /** Visual size. `lg` is reserved for hero/profile entries. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Optional pre-existing className override. */
  className?: string;
  /** Apply numeral entrance animation on mount. */
  animate?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<Props['size']>, string> = {
  xs: 'text-[9.5px]',
  sm: 'text-[10.5px]',
  md: 'text-[12.5px]',
  lg: 'text-[14px]'
};

/**
 * Almanac index marker. Renders `№ XX` with tabular figures so columns of
 * indices align pixel-perfectly. Always uppercase, mono, bronze-toned.
 */
export function IndexNumeral({
  value,
  size = 'sm',
  className,
  animate
}: Props) {
  const padded = value.toString().padStart(2, '0');
  return (
    <span
      className={cn(
        'vlm-numeral inline-flex shrink-0 items-baseline gap-0.5 font-bold',
        SIZE_CLASSES[size],
        animate && 'vlm-numeral-fade',
        className
      )}
      aria-hidden
    >
      <span className="opacity-70">№</span>
      <span>{padded}</span>
    </span>
  );
}
