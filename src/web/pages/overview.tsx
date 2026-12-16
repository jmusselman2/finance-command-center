import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { formatLongDate } from '@shared/dates/calendar';
import type { Overview } from '@shared/schemas/api';
import { CashFlowPanel } from '../components/overview/cash-flow-panel';
import { NeedsAttention } from '../components/overview/needs-attention';
import { NetWorthPanel } from '../components/overview/net-worth-panel';
import { NextThirtyDays } from '../components/overview/next-thirty-days';
import { SafeToSpendPanel } from '../components/overview/safe-to-spend';
import { ThisMonth } from '../components/overview/this-month';
import { PageHeader } from '../components/page';
import { ErrorState } from '../components/states';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { Skeleton } from '../components/ui/controls';
import { api, useApi, useMeta } from '../lib/api';
import { cn } from '../lib/cn';

const FIRST_STEPS = [
  { title: 'Link an account', body: 'Connect banks, cards and brokerages through Plaid.', href: '/accounts?link=1', label: 'Link account' },
  { title: 'Or add accounts by hand', body: 'Manual accounts carry an as-of date and evidence note.', href: '/accounts?new=1', label: 'Add manual account' },
  { title: 'Or import a file', body: 'CSV with a saved column mapping, or OFX/QFX.', href: '/import', label: 'Import' },
] as const;

function FirstRun() {
  return (
    <Card>
      <CardHeader title="Nothing is tracked yet" description="There are no accounts, so there is no net worth, spending or debt to show. Nothing here is $0; it is simply unknown." />
      <CardBody>
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {FIRST_STEPS.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-3 bg-hover p-4">
              <p className="text-body font-medium text-fg">{step.title}</p>
              <p className="text-body text-fg-2">{step.body}</p>
              <Button asChild size="sm" variant={index === 0 ? 'primary' : 'secondary'} className={cn('mt-auto self-start', index > 0 && 'bg-bg')}>
                <Link to={step.href}>{step.label}</Link>
              </Button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-caption text-fg-2">Want to look around first? Load demo data in Settings → Data.</p>
      </CardBody>
    </Card>
  );
}

/** Same footprint as the page, so nothing jumps when the data arrives. */
function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-12" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-[232px]" />
      <Skeleton className="h-[240px]" />
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
        <Skeleton className="h-[320px] lg:col-span-7" />
        <Skeleton className="h-[320px] lg:col-span-5" />
      </div>
    </div>
  );
}

function Sections({ data, today }: { data: Overview; today: Parameters<typeof NextThirtyDays>[0]['today'] }) {
  const location = useLocation();
  // An attention item links to #timeline. The router doesn't scroll to it, and the key makes a repeated click work.
  useEffect(() => {
    if (location.hash === '#timeline') document.getElementById('timeline')?.scrollIntoView();
  }, [location.hash, location.key]);
  return (
    <div className="flex flex-col gap-12">
      <SafeToSpendPanel data={data.safeToSpend} />
      <NextThirtyDays events={data.timeline} undated={data.undated} today={today} nextPayday={data.safeToSpend.nextPayday} />
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <NeedsAttention items={data.attention} />
        </div>
        <div className="lg:col-span-5">
          <NetWorthPanel today={today} netWorth={data.netWorth} debt={data.debt} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <ThisMonth month={data.monthSpending} categories={data.categorySpending} />
        </div>
        <div className="lg:col-span-7">
          <CashFlowPanel months={data.cashFlow} />
        </div>
      </div>
    </div>
  );
}

export function OverviewPage() {
  const meta = useMeta();
  const query = useApi(['overview'], api.overview);
  return (
    <>
      <PageHeader title="Overview" inline description={meta.data ? formatLongDate(meta.data.today) : '\u00a0'} />
      {query.isError || meta.isError ? (
        <Card>
          <ErrorState error={query.error ?? meta.error} onRetry={() => void Promise.all([query.refetch(), meta.refetch()])} />
        </Card>
      ) : query.isPending || !meta.data ? (
        <OverviewSkeleton />
      ) : meta.data.mode === 'empty' ? (
        <FirstRun />
      ) : (
        <Sections data={query.data} today={meta.data.today} />
      )}
    </>
  );
}
