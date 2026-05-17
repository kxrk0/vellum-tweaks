import type { HTMLAttributes } from 'react';
import { cn } from '@renderer/lib/cn';
import type { RiskLevel } from '@shared/types';

export function Badge({
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium',
        'border border-border-default bg-bg-elevated text-text-secondary',
        className
      )}
      {...rest}
    />
  );
}

const riskStyles: Record<RiskLevel, string> = {
  safe: 'border-[rgba(110,166,113,0.3)] bg-[rgba(110,166,113,0.1)] text-success',
  moderate: 'border-[rgba(212,160,91,0.3)] bg-[rgba(212,160,91,0.1)] text-warning',
  advanced: 'border-[rgba(201,87,87,0.3)] bg-[rgba(201,87,87,0.1)] text-danger'
};

const riskLabels: Record<RiskLevel, string> = {
  safe: 'Güvenli',
  moderate: 'Orta',
  advanced: 'İleri'
};

export function RiskBadge({ risk }: { risk: RiskLevel }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium',
        'border',
        riskStyles[risk]
      )}
    >
      {riskLabels[risk]}
    </span>
  );
}
