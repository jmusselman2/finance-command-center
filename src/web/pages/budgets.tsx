import { ChevronLeft, ChevronRight, Copy, PiggyBank, Repeat2 } from 'lucide-react';
import { useState } from 'react';
import { addMonthsToKey, formatLongDate, formatMonthKeyLong } from '@shared/dates/calendar';
import { absCents, cents, centsToDecimalString, formatMoney, ratioBasisPoints, tryParseMoney } from '@shared/money/cents';
import type { BudgetLineDto, BudgetsResponse } from '@shared/schemas/api';
import { categoryColor, CategoryChip, useCategoryLookup } from '../components/category';
import { CoverageNote, KnownMoney, Money, UnknownValue } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { ProgressBar, Switch } from '../components/ui/controls';
import { Input } from '../components/ui/input';
import { Tooltip } from '../components/ui/tooltip';
import { api, send, useAction, useApi, useMeta } from '../lib/api';
import { cn } from '../lib/cn';
import { useToast } from '../lib/toast';

function BudgetAmount({ line, month }: { line: BudgetLineDto; month: string }) {
  const { notify } = useToast();
  const [value, setValue] = useState(line.budget === null ? '' : centsToDecimalString(line.budget));
  const save = useAction((input: { amount: string | null; rollover: boolean }) => send('/api/budgets', 'PUT', { month, categoryId: line.categoryId, ...input }), { onError: (e) => notify('error', e.message) });
  const invalid = value.trim() !== '' && tryParseMoney(value) === null;
  const commit = () => {
    if (invalid) return;
    const current = line.budget === null ? '' : centsToDecimalString(line.budget);
    if (value.trim() === current) return;
    save.mutate({ amount: value.trim() === '' ? null : value, rollover: line.rollover });
  };
  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setValue(line.budget === null ? '' : centsToDecimalString(line.budget));
      }}
      inputMode="decimal"
      placeholder="Set"
      aria-label="Monthly budget"
      aria-invalid={invalid}
      className="h-8 w-28 text-right tabular"
    />
  );
}

const averageLabel = (months: number) => (months === 6 || months === 0 ? '6-month avg' : `${months}-month avg`);

function statusBadge(line: BudgetLineDto) {
  switch (line.status) {
    case 'over':
      return <Badge tone="negative">Over</Badge>;
    case 'over_pace':
      return <Badge tone="warning">Ahead of pace</Badge>;
    case 'on_pace':
      return line.paceTarget === null ? <Badge tone="neutral">Fixed bill</Badge> : <Badge tone="positive">On pace</Badge>;
    case 'under':
      return <Badge tone="neutral">Under</Badge>;
    case 'no_budget':
      return <Badge tone="outline">No budget</Badge>;
    case 'unknown':
      return <Badge tone="neutral">Pace unknown</Badge>;
  }
}

function BudgetRow({ line, data }: { line: BudgetLineDto; data: BudgetsResponse }) {
  const { get } = useCategoryLookup();
  const { notify } = useToast();
  const category = get(line.categoryId);
  const rollover = useAction((value: boolean) => send('/api/budgets', 'PUT', { month: data.month, categoryId: line.categoryId, amount: line.budget === null ? null : centsToDecimalString(line.budget), rollover: value }), { onError: (e) => notify('error', e.message) });
  const spent = line.spent ?? cents(0);
  const used = line.available !== null && line.available > 0 ? (ratioBasisPoints(spent, line.available) ?? 0) : spent > 0 && line.budget !== null ? 10000 : 0;
  const marker = data.isCurrentMonth && line.paceTarget !== null ? Math.round((data.dayOfMonth / data.daysInMonth) * 10000) : null;
  return (
    <li className="grid grid-cols-1 gap-3 border-t border-border py-4 first:border-t-0 lg:grid-cols-[minmax(264px,1.2fr)_minmax(220px,2fr)_104px_104px_184px] lg:items-center lg:gap-6">
      <div className="flex items-center justify-between gap-2">
        <CategoryChip categoryId={line.categoryId === 'uncategorized' ? null : line.categoryId} />
        <span>{statusBadge(line)}</span>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2 text-body">
          <span>
            <KnownMoney cents={line.spent} reason={data.coverage.note} className="font-medium" />
            <span className="text-fg-3"> of </span>
            {line.budget === null ? <span className="text-fg-3">no budget</span> : <KnownMoney cents={line.available} reason="Rollover unknown: an earlier month isn’t fully covered by transactions." tone="plain" className="text-fg-2" />}
          </span>
          {line.remaining !== null ? (
            <span className={cn('text-caption tabular', line.remaining < 0 ? 'text-negative' : 'text-fg-3')}>{line.remaining < 0 ? `${formatMoney(absCents(line.remaining))} over` : `${formatMoney(line.remaining)} left`}</span>
          ) : null}
        </div>
        {line.budget !== null && line.status !== 'unknown' ? <ProgressBar valueBps={used} markerBps={marker} color={categoryColor(category)} label={`${category?.name ?? 'Category'} spending against budget`} /> : <div className="h-2" />}
        {line.carriedIn === null ? <span className="text-caption text-fg-2">Rollover unknown: an earlier month isn’t fully covered by transactions.</span> : null}
        {line.carriedIn !== null && line.carriedIn !== 0 ? <span className="text-caption text-fg-3">Includes {formatMoney(line.carriedIn, { signed: true })} rolled over from last month</span> : null}
      </div>
      <div className="flex items-center justify-between lg:block lg:text-right">
        <span className="text-caption text-fg-3 lg:hidden">{averageLabel(line.averageMonths)}</span>
        {line.sixMonthAverage === null ? <UnknownValue reason="No fully covered month to average." className="text-body" /> : <Money cents={line.sixMonthAverage} tone="plain" className="text-body text-fg-2" />}
      </div>
      <div className="flex items-center justify-between lg:block lg:text-right">
        <span className="text-caption text-fg-3 lg:hidden">Last month</span>
        <KnownMoney cents={line.lastMonth} reason="Last month isn’t fully covered by transactions." tone="plain" className="text-body text-fg-2" />
      </div>
      <div className="flex items-center justify-between gap-3 lg:justify-end">
        {line.categoryId === 'uncategorized' ? (
          <span className="text-caption text-fg-3">Categorize these</span>
        ) : (
          <>
            <Tooltip content={line.rollover ? 'Rollover on: unspent (or overspent) amounts carry into next month.' : 'Rollover off'}>
              <span className="flex items-center gap-1">
                <Repeat2 className={cn('size-4', line.rollover ? 'text-accent' : 'text-fg-3')} aria-hidden />
                <Switch checked={line.rollover} onCheckedChange={(v) => rollover.mutate(v)} ariaLabel={`Rollover for ${category?.name ?? 'category'}`} disabled={line.budget === null} />
              </span>
            </Tooltip>
            <BudgetAmount key={`${data.month}-${line.categoryId}-${line.budget ?? 'none'}`} line={line} month={data.month} />
          </>
        )}
      </div>
    </li>
  );
}

export function BudgetsPage() {
  const meta = useMeta();
  const [month, setMonth] = useState<string | null>(null);
  const query = useApi(['budgets', month], () => api.budgets(month), { placeholderData: (p) => p });
  const { notify } = useToast();
  const copy = useAction((m: string) => send('/api/budgets/copy-last-month', 'POST', { month: m }), {
    onSuccess: (r) => notify('success', `Copied ${(r as { copied: number }).copied} budget(s) from last month.`),
    onError: (e) => notify('error', e.message),
  });
  const data = query.data;
  const current = data?.month ?? month ?? meta.data?.today.slice(0, 7) ?? '';
  const lines = (data?.lines ?? []).slice().sort((a, b) => (a.budget === null ? 1 : 0) - (b.budget === null ? 1 : 0) || (b.usedBps ?? 0) - (a.usedBps ?? 0));
  return (
    <>
      <PageHeader
        title="Budgets"
        description="Monthly budget per category. For variable categories the marker shows where spending would be today at an even pace."
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonthsToKey(current, -1))}>
                <ChevronLeft aria-hidden />
              </Button>
              <span className="w-36 text-center text-body font-medium text-fg">{current ? formatMonthKeyLong(current) : ''}</span>
              <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => setMonth(addMonthsToKey(current, 1))}>
                <ChevronRight aria-hidden />
              </Button>
            </div>
            <Button onClick={() => copy.mutate(current)} loading={copy.isPending} disabled={!data?.hasPreviousMonthBudgets}>
              <Copy aria-hidden />
              Copy last month
            </Button>
          </>
        }
      />
      {query.isPending ? (
        <PageSkeleton panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader
              title={formatMonthKeyLong(data.month)}
              description={
                data.lines.every((l) => l.budget === null) ? (
                  'No budgets set for this month'
                ) : (
                <span>
                  Spent <KnownMoney cents={data.totals.budgetedSpent} reason={data.coverage.note} tone="plain" className="text-fg" /> of <KnownMoney cents={data.totals.available} reason="Rollover unknown: an earlier month isn’t fully covered by transactions." tone="plain" className="text-fg" /> available
                  {data.totals.spent !== null && data.totals.spent !== data.totals.budgetedSpent ? (
                    <>
                      {' '}
                      · <Money cents={data.totals.spent} tone="plain" /> in all categories
                    </>
                  ) : null}
                  {data.isCurrentMonth ? ` · day ${data.dayOfMonth} of ${data.daysInMonth}` : ''}
                </span>
                )
              }
            />
            <CardBody>
              <CoverageNote coverage={data.coverage} className="mb-3" />
              {lines.length === 0 ? (
                <EmptyState
                  icon={PiggyBank}
                  title="No budgets for this month"
                  body="Set an amount next to any category, or copy last month’s budgets."
                  action={data.hasPreviousMonthBudgets ? <Button variant="primary" onClick={() => copy.mutate(data.month)}>Copy last month</Button> : undefined}
                />
              ) : (
                <>
                  <div className="hidden grid-cols-[minmax(264px,1.2fr)_minmax(220px,2fr)_104px_104px_184px] gap-6 pb-2 text-caption font-medium text-fg-3 lg:grid">
                    <span>Category</span>
                    <span>Spent / available</span>
                    <span className="text-right">{averageLabel(lines[0]?.averageMonths ?? 6)}</span>
                    <span className="text-right">Last month</span>
                    <span className="text-right">Budget</span>
                  </div>
                  <ul>
                    {lines.map((line) => (
                      <BudgetRow key={line.categoryId} line={line} data={data} />
                    ))}
                  </ul>
                </>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Sinking funds" description="Irregular costs set aside monthly so they never surprise the budget." />
            <CardBody>
              {data.sinkingFunds.length === 0 ? (
                <EmptyState icon={PiggyBank} title="No sinking funds" body="Add irregular costs (insurance, tuition, trips) in Settings → Household." />
              ) : (
                <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {data.sinkingFunds.map((fund) => {
                    const pct = fund.target && fund.funded !== null && fund.target > 0 ? (ratioBasisPoints(fund.funded, fund.target) ?? 0) : 0;
                    return (
                      <li key={fund.id} className="flex flex-col gap-3 rounded-md border border-border p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-body font-medium text-fg">{fund.name}</p>
                            <p className="text-caption text-fg-3">{fund.dueDate ? `Due ${formatLongDate(fund.dueDate)}` : 'Due date not set'}</p>
                          </div>
                          {fund.target === null ? <Badge tone="warning">Needs target</Badge> : fund.onTrack === null ? <Badge tone="warning">Assumed, not verified</Badge> : fund.onTrack ? <Badge tone="positive">On track</Badge> : <Badge tone="warning">Behind</Badge>}
                        </div>
                        {fund.target !== null ? (
                          <>
                            {fund.funded !== null ? <ProgressBar valueBps={pct} label={`${fund.name} funded`} /> : null}
                            <div className="flex justify-between text-body">
                              <span className="text-fg-2">
                                {fund.funded !== null ? `${formatMoney(fund.funded)} of ${formatMoney(fund.target)}` : fund.accruedToDate !== null ? `Plan: ${formatMoney(fund.accruedToDate)} of ${formatMoney(fund.target)} by now` : `Target ${formatMoney(fund.target)}`}
                              </span>
                              <span className="text-fg-3 tabular">{fund.monthlyAccrual !== null ? `${formatMoney(fund.monthlyAccrual)}/mo` : ''}</span>
                            </div>
                            <p className="text-caption text-fg-3">
                              {fund.fundedSource === 'linked_account' ? 'Held in a linked account.' : fund.accruedToDate !== null ? 'Nothing shows this was set aside. The planned amount is still held back from Safe to spend.' : 'Set a due date to plan a monthly amount.'}
                              {fund.neededByDue !== null && fund.neededByDue > 0 ? ` ${formatMoney(fund.neededByDue)} ${fund.funded === null ? 'more if the plan was followed.' : 'still needed by the due date.'}` : ''}
                            </p>
                          </>
                        ) : (
                          <p className="text-body text-fg-2">{fund.targetNote ?? 'Set the cost to start accruing.'}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
