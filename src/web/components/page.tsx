import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-title font-semibold tracking-tight text-fg">{title}</h1>
        {description ? <p className="mt-1 text-body text-fg-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionTitle({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <h2 id={id} className={cn('text-section font-semibold text-fg', className)}>
      {children}
    </h2>
  );
}

export function Caption({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-caption text-fg-3', className)}>{children}</p>;
}

/** Label/value row used in detail panels and math breakdowns. */
export function StatRow({ label, value, hint, emphasis }: { label: ReactNode; value: ReactNode; hint?: ReactNode; emphasis?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 py-2', emphasis && 'border-t border-border pt-3 font-semibold')}>
      <dt className="min-w-0">
        <span className="block text-body text-fg-2">{label}</span>
        {hint ? <span className="block text-caption text-fg-3">{hint}</span> : null}
      </dt>
      <dd className="text-right text-body text-fg">{value}</dd>
    </div>
  );
}
