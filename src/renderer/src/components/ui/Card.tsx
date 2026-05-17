import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '@renderer/lib/cn';

export const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...rest }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded-2xl border border-border-subtle',
        'bg-[linear-gradient(180deg,rgba(26, 26, 26, 0.5)_0%,rgba(16, 16, 16, 1)_100%)]',
        className
      )}
      {...rest}
    />
  )
);
Card.displayName = 'Card';

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('border-b border-border-subtle px-6 py-5', className)} {...rest} />;
}

export function CardTitle({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('font-display text-[15px] font-semibold tracking-tight text-text-primary', className)}
      {...rest}
    />
  );
}

export function CardDescription({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-1 text-[12.5px] text-text-secondary', className)} {...rest} />;
}

export function CardContent({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-6 py-5', className)} {...rest} />;
}
