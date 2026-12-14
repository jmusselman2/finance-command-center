import { CircleAlert, RefreshCw, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ApiError } from '../lib/api';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Skeleton } from './ui/controls';

export function EmptyState({ icon: Icon, title, body, action, className }: { icon: LucideIcon; title: string; body: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      <span className="flex size-12 items-center justify-center rounded-full bg-hover text-fg-2">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="max-w-[420px]">
        <p className="text-emph font-medium text-fg">{title}</p>
        <p className="mt-1 text-body text-fg-2">{body}</p>
      </div>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: ApiError | Error | null; onRetry: () => void; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)} role="alert">
      <span className="flex size-12 items-center justify-center rounded-full bg-negative-soft text-negative">
        <CircleAlert className="size-5" aria-hidden />
      </span>
      <div className="max-w-[420px]">
        <p className="text-emph font-medium text-fg">This didn’t load</p>
        <p className="mt-1 text-body text-fg-2">{error?.message ?? 'Something went wrong.'}</p>
      </div>
      <Button onClick={onRetry} size="sm">
        <RefreshCw aria-hidden />
        Try again
      </Button>
    </div>
  );
}

/** Generic page skeleton: header, KPI row and two panels — same footprint as real content. */
export function PageSkeleton({ kpis = 0, panels = 2 }: { kpis?: number; panels?: number }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      {kpis > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: kpis }, (_, i) => (
            <div key={i} className="h-[136px] rounded-lg border border-border bg-surface p-6">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="mt-4 h-8 w-40" />
              <Skeleton className="mt-4 h-4 w-24" />
            </div>
          ))}
        </div>
      ) : null}
      {Array.from({ length: panels }, (_, i) => (
        <div key={i} className="rounded-lg border border-border bg-surface p-6">
          <Skeleton className="h-5 w-48" />
          <div className="mt-6 flex flex-col gap-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-12 items-center gap-4 border-b border-border px-4">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  );
}
