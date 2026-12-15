import { Check, Repeat, TrendingUp, X } from 'lucide-react';
import { formatShortDate } from '@shared/dates/calendar';
import { formatMoney } from '@shared/money/cents';
import type { RecurringItem } from '@shared/schemas/api';
import { CategoryChip } from '../components/category';
import { Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { api, send, useAction, useApi } from '../lib/api';
import { cn } from '../lib/cn';
import { useToast } from '../lib/toast';

function ItemRow({ item }: { item: RecurringItem }) {
  const { notify } = useToast();
  const decide = useAction((status: 'confirmed' | 'dismissed' | 'detected') => send(`/api/recurring/${encodeURIComponent(item.merchantKey)}/decision`, 'POST', { status }), { onError: (e) => notify('error', e.message) });
  return (
    <li className="grid grid-cols-1 gap-3 border-t border-border py-4 first:border-t-0 md:grid-cols-[minmax(200px,1.4fr)_1fr_120px_120px_auto] md:items-center md:gap-6">
      <div className="flex min-w-0 items-center gap-3">
        <CategoryChip categoryId={item.categoryId} showName={false} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-body font-medium text-fg">
            <span className="truncate">{item.displayName}</span>
            {item.isNew ? <Badge tone="info">New</Badge> : null}
            {item.priceIncrease ? (
              <Badge tone="warning">
                <TrendingUp aria-hidden />
                {formatMoney(item.priceIncrease.from)} → {formatMoney(item.priceIncrease.to)}
              </Badge>
            ) : null}
            {item.stopped ? <Badge tone="neutral">Stopped</Badge> : null}
          </p>
          <p className="text-caption text-fg-3">
            {item.cadenceLabel} · {item.occurrences} charges since {formatShortDate(item.firstDate)}
          </p>
        </div>
      </div>
      <div className="text-body text-fg-2">
        {item.stopped || item.nextExpected === null
          ? `Last charged ${formatShortDate(item.lastDate)}`
          : item.nextStatus === 'upcoming'
            ? `Next ~${formatShortDate(item.nextExpected)}`
            : item.nextStatus === 'late'
              ? `Expected ~${formatShortDate(item.nextExpected)}, not seen yet`
              : `Last charged ${formatShortDate(item.lastDate)}. No data since`}
      </div>
      <div className="flex justify-between md:block md:text-right">
        <span className="text-caption text-fg-3 md:hidden">Per charge</span>
        {item.cadence === 'usage' ? (
          <span className="text-body tabular text-fg">
            {formatMoney(item.amountMin)}–{formatMoney(item.amountMax)}
          </span>
        ) : (
          <Money cents={item.lastAmount} tone="plain" className="text-body" />
        )}
      </div>
      <div className="flex justify-between md:block md:text-right">
        <span className="text-caption text-fg-3 md:hidden">Per year</span>
        <span>
          <Money cents={item.annualized} tone="plain" className={cn('text-body', item.stopped ? 'text-fg-3' : 'font-medium text-fg')} />
          {item.annualizedSince ? <span className="block text-caption text-fg-2">since {formatShortDate(item.annualizedSince)} only</span> : null}
        </span>
      </div>
      <div className="flex justify-end gap-2">
        {item.status !== 'confirmed' ? (
          <Button size="sm" onClick={() => decide.mutate('confirmed')} aria-label={`Confirm ${item.displayName}`}>
            <Check aria-hidden />
            Confirm
          </Button>
        ) : item.priceIncrease ? (
          <Button size="sm" onClick={() => decide.mutate('confirmed')} aria-label={`Accept price: ${item.displayName}`}>
            Accept price
          </Button>
        ) : null}
        {item.status !== 'dismissed' ? (
          <Button size="sm" variant="ghost" onClick={() => decide.mutate('dismissed')} aria-label={`Dismiss ${item.displayName}`}>
            <X aria-hidden />
            Dismiss
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => decide.mutate('detected')}>
            Restore
          </Button>
        )}
      </div>
    </li>
  );
}

function Section({ title, description, items }: { title: string; description: string; items: readonly RecurringItem[] }) {
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <CardBody>
        <ul>
          {items.map((item) => (
            <ItemRow key={item.merchantKey} item={item} />
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

/** Two charges are needed to see a cadence, so short history hides the slower ones. */
function historyLimit(days: number): string | null {
  const hidden = days < 91 ? 'Quarterly, twice-yearly and yearly' : days < 182 ? 'Twice-yearly and yearly' : days < 365 ? 'Yearly' : null;
  return hidden && days > 0 ? `Based on ${days} days of history. ${hidden} charges can’t be detected yet.` : null;
}

export function RecurringPage() {
  const query = useApi(['recurring'], api.recurring);
  const data = query.data;
  const review = data?.items.filter((i) => i.status === 'detected') ?? [];
  const confirmed = data?.items.filter((i) => i.status === 'confirmed') ?? [];
  const dismissed = data?.items.filter((i) => i.status === 'dismissed') ?? [];
  return (
    <>
      <PageHeader
        title="Recurring"
        description="Detected from your history: same merchant, amount within ±10%, regular cadence. Confirm what’s real."
        actions={
          data ? (
            <div className="text-right">
              <p className="text-caption text-fg-3">Confirmed, per year</p>
              <Money cents={data.annualizedConfirmed} tone="plain" className="text-section font-semibold text-fg" />
            </div>
          ) : null
        }
      />
      {query.isPending ? (
        <PageSkeleton panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.items.length === 0 ? (
        <Card>
          <EmptyState icon={Repeat} title="No recurring charges detected yet" body="Detection needs at least two charges from the same merchant at a regular cadence. Check back after a few months of history." />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {historyLimit(data.historyDays) ? <p className="rounded-md border border-border bg-info-soft px-4 py-3 text-body text-fg">{historyLimit(data.historyDays)}</p> : null}
          <Section title="Needs review" description={`${review.length} detected item${review.length === 1 ? '' : 's'}`} items={review} />
          <Section title="Confirmed" description={`Annualized ${formatMoney(data.annualizedConfirmed)}. Usage-based and on/off items use the last 12 months of actual charges.`} items={confirmed} />
          <Section title="Dismissed" description="Not counted in totals" items={dismissed} />
        </div>
      )}
    </>
  );
}
