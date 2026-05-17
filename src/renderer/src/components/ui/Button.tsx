import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        // .aurora-glow already paints a white surface and sets the text
        // colour to var(--bg-base) — adding `text-white` here used to win
        // by Tailwind layering and produced a white-on-white invisible
        // label. We let the CSS class drive the colour and only layer
        // typography.
        primary:
          'aurora-glow btn-primary-glow font-semibold tracking-tight',
        secondary:
          'bg-bg-elevated text-text-primary border border-border-default hover:border-border-strong hover:bg-[rgba(28,28,42,0.85)]',
        ghost:
          'text-text-secondary hover:bg-bg-elevated hover:text-text-primary',
        outline:
          'border border-border-default text-text-primary hover:border-accent hover:text-accent',
        danger:
          'bg-danger text-white hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger',
        success: 'bg-success text-white hover:brightness-110'
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-3.5 text-sm',
        lg: 'h-11 px-4 text-base',
        xl: 'h-12 px-5 text-base'
      }
    },
    defaultVariants: { variant: 'secondary', size: 'md' }
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...rest }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...rest} />
  )
);
Button.displayName = 'Button';
