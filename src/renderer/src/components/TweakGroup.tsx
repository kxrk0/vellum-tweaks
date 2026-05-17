import type { ReactNode } from 'react';
import { Card } from './ui/Card';

interface Props {
  title: string;
  description?: string;
  children: ReactNode;
}

export function TweakGroup({ title, description, children }: Props) {
  return (
    <section className="mb-6">
      <header className="mb-2 px-1">
        <h2 className="text-[14px] font-semibold tracking-tight text-text-primary">{title}</h2>
        {description && (
          <p className="mt-0.5 text-xs text-text-secondary">{description}</p>
        )}
      </header>
      <Card className="overflow-hidden">{children}</Card>
    </section>
  );
}
