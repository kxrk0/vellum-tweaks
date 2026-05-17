import * as RadixSwitch from '@radix-ui/react-switch';
import { forwardRef } from 'react';
import { cn } from '@renderer/lib/cn';

/**
 * Toggle switch.
 *
 * OFF: dark charcoal track, white thumb — thumb stands out against the
 *   dark fill, classic "off" cue.
 * ON: success-green track (`var(--success)` #50e3c2), white thumb. The
 *   green carries the active/positive semantic the rest of the app uses
 *   for "applied" states (KAYITLI badge, latency dashboard health dot,
 *   success toast). Earlier builds used pure white for the ON track,
 *   which collapsed the toggle into a flat beige pill — the green
 *   restores both contrast and meaning.
 *
 * The track gets a soft outer glow when ON to amplify the active state
 * without being noisy at small size. Inner ring is a darker green for
 * depth so it doesn't look like a flat blob.
 */
export const Switch = forwardRef<
  React.ElementRef<typeof RadixSwitch.Root>,
  React.ComponentPropsWithoutRef<typeof RadixSwitch.Root>
>(({ className, ...rest }, ref) => (
  <RadixSwitch.Root
    ref={ref}
    className={cn(
      'relative inline-flex h-[18px] w-[32px] shrink-0 cursor-pointer items-center rounded-full',
      'bg-border-default data-[state=checked]:bg-success',
      'transition-[background-color,box-shadow] duration-200 ease-out',
      'disabled:cursor-not-allowed disabled:opacity-50',
      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-success',
      // ON state: outer glow + inner ring for tactile depth
      'data-[state=checked]:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18),0_0_10px_-2px_rgba(80,227,194,0.5)]',
      className
    )}
    {...rest}
  >
    <RadixSwitch.Thumb
      className={cn(
        'block h-3.5 w-3.5 translate-x-0.5 rounded-full bg-white',
        'transition-transform duration-200 ease-out',
        'data-[state=checked]:translate-x-[14px]',
        'shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
      )}
    />
  </RadixSwitch.Root>
));
Switch.displayName = 'Switch';
