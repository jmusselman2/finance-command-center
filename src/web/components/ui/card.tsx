import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-lg border border-border bg-surface shadow-card', className)} {...props} />;
}

export function CardHeader({ title, description, actions, className, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 px-4 pt-4 md:px-6 md:pt-6', className)}>
      <div className="min-w-0">
        <h2 id={id} className="text-emph font-semibold text-fg">
          {title}
        </h2>
        {description ? <p className="mt-1 text-body text-fg-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-4 pt-4 pb-4 md:px-6 md:pb-6', className)} {...props} />;
}
