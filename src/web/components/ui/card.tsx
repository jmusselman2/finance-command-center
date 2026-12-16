import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** A section of a page. It has no box: space and a heading separate sections, because lines mean certainty. */
export function Card(props: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} />;
}

export function CardHeader({ title, description, actions, className, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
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
  return <div className={cn('pt-4', className)} {...props} />;
}
