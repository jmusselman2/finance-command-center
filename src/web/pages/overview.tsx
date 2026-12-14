import { ArrowRight, CalendarClock, CheckCircle2, CircleAlert, CreditCard, HandHeart, Landmark, Receipt, Sparkles, TriangleAlert, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatLongDate, formatMonthKeyLong, formatShortDate, formatWeekdayDate } from '@shared/dates/calendar';
import { cents, formatMoney, ratioBasisPoints, subCents } from '@shared/money/cents';
import { basisPointsToPercent } from '@shared/money/rates';
import type { AttentionItem, Overview, TimelineEvent } from '@shared/schemas/api';
import { categoryColor, CategoryChip, useCategoryLookup } from '../components/category';
import { axisMoney, axisMonth, ChartTooltipBox, Legend } from '../components/chart';
import { AnimatedMoney, KpiCard } from '../components/kpi';
import { Money, TotalNote, UnknownValue } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { ProgressBar } from '../components/ui/controls';
import { api, useApi, useMeta } from '../lib/api';
import { cn } from '../lib/cn';

function SafeToSpendMath({ data }: { data: Overview['safeToSpend'] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="mb-1 font-medium text-fg">How this is calculated</p>
      {data.lines.map((line) => (
        <div key={`${line.label}-${line.detail ?? ''}`} className={cn('flex justify-between gap-4', line.kind === 'result' && 'mt-1 border-t border-border pt-2 font-semibold')}>
          <span className="text-fg-2">
            {line.label}
            {line.detail ? <span className="block text-caption text-fg-3">{line.detail}</span> : null}
          </span>
          <Money cents={line.amount} />
        </div>
      ))}
      {data.lines.length === 0 ? <p className="text-fg-2">{data.figure.explanation}</p> : null}
    </div>
  );
}

function Kpis({ data }: { data: Overview }) {
  const nw = data.netWorth;
  const safe = data.safeToSpend;
  const month = data.monthSpending;
  const debt = data.debt;
  const paceBps = month.budget && month.budget > 0 ? (ratioBasisPoints(month.spent, month.budget) ?? 0) : 0;
  const markerBps = month.budget && month.paceTarget !== null ? (ratioBasisPoints(month.paceTarget, month.budget) ?? 0) : null;
  const paceText =
    month.paceStatus === 'no_budget'
      ? 'No budget set for this month'
      : month.paceStatus === 'over'
        ? `Over budget by ${formatMoney(subCents(month.spent, month.budget ?? month.spent))}`
        : month.paceStatus === 'over_pace'
          ? `Ahead of pace by ${formatMoney(subCents(month.spent, month.paceTarget ?? month.spent))}`
          : 'On pace for the month';
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        title="Tracked net worth"
        valueLabel="tracked net worth"
        info={
          <div className="flex flex-col gap-1">
            <div className="flex justify-between gap-4"><span className="text-fg-2">Assets</span><Money cents={nw.assets.cents} /></div>
            <div className="flex justify-between gap-4"><span className="text-fg-2">Liabilities</span><Money cents={nw.liabilities.cents} /></div>
            <p className="mt-1 text-caption text-fg-3">Unknown balances are excluded, never counted as $0. Margin is already netted inside brokerage equity.</p>
          </div>
        }
        value={<AnimatedMoney cents={nw.net} />}
        footer={
          <div className="flex flex-col gap-1">
            <span>{nw.change30d === null ? 'No 30-day history yet' : <><Money cents={nw.change30d} signed tone="change" /> in 30 days</>}</span>
            <TotalNote total={nw.total} />
          </div>
        }
      />
      <KpiCard
        title="Safe to spend until payday"
        valueLabel="safe to spend"
        info={<SafeToSpendMath data={safe} />}
        value={safe.figure.cents === null ? <UnknownValue reason={safe.figure.explanation} className="text-section" /> : <AnimatedMoney cents={safe.figure.cents} />}
        footer={
          safe.nextPayday ? (
            <span>
              Until {formatWeekdayDate(safe.nextPayday)} · {safe.daysUntilPayday} day{safe.daysUntilPayday === 1 ? '' : 's'}
              {safe.figure.status === 'stale' ? <span className="mt-1 block text-caption text-warning">Uses a stale balance</span> : null}
            </span>
          ) : (
            'Payday not detected yet'
          )
        }
      />
      <KpiCard
        title={`Spent in ${formatMonthKeyLong(month.month).split(' ')[0] ?? ''}`}
        valueLabel="month-to-date spending"
        info={<span>Spending excludes transfers, card payments and loan principal. Refunds reduce their category. Includes {formatMoney(month.pendingIncluded)} pending. The marker shows today’s pace: fixed bills as paid, everything else spread evenly over the month.</span>}
        value={<AnimatedMoney cents={month.spent} />}
        footer={
          <div className="flex flex-col gap-2">
            <span>{month.budget === null ? 'No budget' : <>of <Money cents={month.budget} /> budget</>}</span>
            {month.budget !== null ? <ProgressBar valueBps={paceBps} markerBps={markerBps} tone={month.paceStatus === 'over' ? 'negative' : month.paceStatus === 'over_pace' ? 'warning' : 'accent'} label="Month-to-date spending against budget" /> : null}
            <span className={cn('flex items-center gap-1 text-caption', month.paceStatus === 'over' ? 'text-negative' : month.paceStatus === 'over_pace' ? 'text-warning' : 'text-fg-3')}>
              {month.paceStatus === 'over' || month.paceStatus === 'over_pace' ? <TriangleAlert className="size-3" aria-hidden /> : null}
              {paceText}
            </span>
          </div>
        }
      />
      <KpiCard
        title="Debt (non-mortgage)"
        valueLabel="debt"
        info={<span>Cards, loans and lines of credit. Margin ({formatMoney(debt.marginExcluded)}) is excluded here because it is already netted inside brokerage equity; see Debt for the gross view.</span>}
        value={<AnimatedMoney cents={debt.total.cents} />}
        footer={
          <div className="flex flex-col gap-1">
            <span>{debt.changeThisMonth === null ? 'No prior month to compare' : <><Money cents={debt.changeThisMonth} signed tone="plain" className={debt.changeThisMonth < 0 ? 'text-positive' : debt.changeThisMonth > 0 ? 'text-negative' : ''} /> this month</>}</span>
            <TotalNote total={debt.total} />
          </div>
        }
      />
    </div>
  );
}

const SEVERITY_ICON = { high: CircleAlert, medium: TriangleAlert, low: Sparkles } as const;
const SEVERITY_TONE = { high: 'text-negative', medium: 'text-warning', low: 'text-fg-3' } as const;
const SEVERITY_LABEL = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' } as const;

const ATTENTION_VISIBLE = 6;

function AttentionList({ items }: { items: readonly AttentionItem[] }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) {
    return <EmptyState icon={CheckCircle2} title="Nothing needs your attention" body="Balances are fresh, bills are covered and nothing looks unusual. Check back after the next sync." />;
  }
  const visible = expanded ? items : items.slice(0, ATTENTION_VISIBLE);
  return (
    <>
      <ol className="flex flex-col">
        {visible.map((item) => {
          const Icon = SEVERITY_ICON[item.severity];
          return (
            <li key={item.id} className="grid grid-cols-[auto_1fr] items-start gap-x-3 border-t border-border py-3 first:border-t-0 first:pt-0 sm:flex">
              <span className={cn('flex h-5 items-center', SEVERITY_TONE[item.severity])}>
                <Icon className="size-4" aria-hidden />
                <span className="sr-only">{SEVERITY_LABEL[item.severity]}:</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body font-medium text-fg">{item.title}</p>
                <p className="mt-1 text-body text-fg-2">{item.reason}</p>
              </div>
              <div className="col-start-2 mt-2 sm:mt-0">
                <Button asChild size="sm" variant="secondary">
                  <Link to={item.action.href} aria-label={`${item.action.label}: ${item.title}`}>
                    {item.action.label}
                  </Link>
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {items.length > ATTENTION_VISIBLE ? (
        <div className="mt-2 border-t border-border pt-3">
          <Button variant="ghost" size="sm" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? 'Show fewer' : `Show ${items.length - ATTENTION_VISIBLE} more (lower priority)`}
          </Button>
        </div>
      ) : null}
    </>
  );
}

const TIMELINE_ICON = { bill: Receipt, transfer: ArrowRight, payday: Wallet, giving: HandHeart, loan_payment: Landmark, card_payment: CreditCard, subscription: Receipt } as const;

function Timeline({ events, today }: { events: readonly TimelineEvent[]; today: string }) {
  if (events.length === 0) return <EmptyState icon={CalendarClock} title="Nothing scheduled" body="No bills, transfers or paydays in the next 30 days. Add fixed commitments in Settings → Household." />;
  const days = [...new Set(events.map((e) => e.date))];
  return (
    <ol className="flex flex-col gap-4" id="timeline">
      {days.map((day) => (
        <li key={day}>
          <p className="text-caption font-medium text-fg-3">{day === today ? 'Today' : formatWeekdayDate(day as never)}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {events
              .filter((e) => e.date === day)
              .map((event, index) => {
                const Icon = TIMELINE_ICON[event.kind];
                return (
                  <li key={`${event.label}-${event.kind}-${index}`} className={cn('flex items-center gap-3 text-body', event.paid && 'text-fg-3')}>
                    <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-sm', event.kind === 'payday' ? 'bg-positive-soft text-positive' : 'bg-hover text-fg-2')}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className={cn('min-w-0 flex-1 truncate', event.kind === 'payday' ? 'font-medium text-fg' : 'text-fg')}>{event.label}</span>
                    {event.paid ? <Badge tone="positive">Paid</Badge> : null}
                    {event.amount !== null ? (
                      <span className={cn('tabular text-right', event.paid && 'line-through')}>
                        {event.kind === 'payday' ? <span className="text-positive">+{formatMoney(event.amount)}</span> : `${event.approximate ? '~' : ''}${formatMoney(event.amount)}`}
                      </span>
                    ) : null}
                  </li>
                );
              })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function CashFlowChart({ data }: { data: Overview['cashFlow'] }) {
  const rows = data.map((m) => ({ month: m.month, income: m.income, spending: m.spending, net: m.net, irregular: m.irregularIncome }));
  return (
    <div>
      <Legend
        items={[
          { label: 'Income', color: 'var(--series-income)' },
          { label: 'Spending', color: 'var(--series-spending)' },
          { label: 'Net', color: 'var(--series-net)', shape: 'line' },
        ]}
      />
      <div className="mt-4 h-[260px]" role="img" aria-label="Income, spending and net for the last 12 months">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }} barGap={2}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickFormatter={axisMonth} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
            <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={56} />
            <ChartTooltip
              cursor={{ fill: 'var(--hover)' }}
              content={({ active, payload, label }) => {
                const row = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                if (!active || !row) return null;
                return (
                  <ChartTooltipBox
                    title={formatMonthKeyLong(String(label))}
                    rows={[
                      { label: 'Income', value: row.income, color: 'var(--series-income)' },
                      { label: 'Spending', value: row.spending, color: 'var(--series-spending)' },
                      { label: 'Net', value: row.net, color: 'var(--series-net)' },
                    ]}
                    {...(row.irregular > 0 ? { footer: `Includes ${formatMoney(row.irregular)} irregular income` } : {})}
                  />
                );
              }}
            />
            <Bar dataKey="income" fill="var(--series-income)" radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="spending" fill="var(--series-spending)" radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Line dataKey="net" stroke="var(--series-net)" strokeWidth={2} dot={false} type="monotone" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function CategoryBars({ data }: { data: Overview['categorySpending'] }) {
  const { get } = useCategoryLookup();
  if (data.length === 0) return <EmptyState icon={Receipt} title="No spending yet this month" body="Category totals appear as transactions post." />;
  const rows = data.slice(0, 8);
  const max = rows[0]?.cents ?? cents(1);
  return (
    <ul className="flex flex-col gap-3" aria-label="Spending by category this month">
      {rows.map((row) => {
        const category = get(row.categoryId);
        return (
          <li key={row.categoryId} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3 text-body">
              <CategoryChip categoryId={row.categoryId === 'uncategorized' ? null : row.categoryId} />
              <Money cents={row.cents} />
            </div>
            <div className="h-2 w-full rounded-full bg-hover" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${basisPointsToPercent(ratioBasisPoints(row.cents, max) ?? 0)}%`, backgroundColor: categoryColor(category) }} />
            </div>
          </li>
        );
      })}
      {data.length > rows.length ? <li className="text-caption text-fg-3">+{data.length - rows.length} smaller categories</li> : null}
    </ul>
  );
}

function FirstRun() {
  const steps = [
    { title: 'Link an account', body: 'Connect banks, cards and brokerages through Plaid.', href: '/accounts?link=1', label: 'Link account' },
    { title: 'Or add accounts by hand', body: 'Manual accounts carry an as-of date and evidence note.', href: '/accounts?new=1', label: 'Add manual account' },
    { title: 'Or import a file', body: 'CSV with a saved column mapping, or OFX/QFX.', href: '/import', label: 'Import' },
  ];
  return (
    <Card>
      <CardHeader title="Nothing is tracked yet" description="There are no accounts, so there is no net worth, spending or debt to show. Nothing here is $0; it is simply unknown." />
      <CardBody>
        <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-3 rounded-md border border-border p-4">
              <p className="text-caption font-medium text-fg-3">Step {index + 1}</p>
              <p className="text-body font-medium text-fg">{step.title}</p>
              <p className="text-body text-fg-2">{step.body}</p>
              <Button asChild size="sm" variant={index === 0 ? 'primary' : 'secondary'} className="mt-auto self-start">
                <Link to={step.href}>{step.label}</Link>
              </Button>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-caption text-fg-3">Want to look around first? Load demo data in Settings → Data.</p>
      </CardBody>
    </Card>
  );
}

export function OverviewPage() {
  const meta = useMeta();
  const query = useApi(['overview'], api.overview);
  return (
    <>
      <PageHeader
        title="Overview"
        description={meta.data ? `${formatLongDate(meta.data.today)}${query.data?.safeToSpend.nextPayday ? ` · Next payday ${formatShortDate(query.data.safeToSpend.nextPayday)}` : ''}` : ' '}
      />
      {query.isPending ? (
        <PageSkeleton kpis={4} panels={2} />
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : meta.data?.mode === 'empty' ? (
        <FirstRun />
      ) : (
        <div className="flex flex-col gap-6">
          <Kpis data={query.data} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <CardHeader title="Needs attention" description={query.data.attention.length > 0 ? `${query.data.attention.length} item${query.data.attention.length === 1 ? '' : 's'}, most important first` : undefined} />
              <CardBody>
                <AttentionList items={query.data.attention} />
              </CardBody>
            </Card>
            <Card className="lg:col-span-4">
              <CardHeader title="Next 30 days" description="Bills, transfers and paydays" />
              <CardBody>
                <Timeline events={query.data.timeline} today={meta.data?.today ?? ''} />
              </CardBody>
            </Card>
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <CardHeader title="Cash flow" description="Last 12 months. Transfers and loan principal are excluded." actions={<Button asChild variant="ghost" size="sm"><Link to="/cash-flow">Details</Link></Button>} />
              <CardBody>
                <CashFlowChart data={query.data.cashFlow} />
              </CardBody>
            </Card>
            <Card className="lg:col-span-4">
              <CardHeader title="Spending by category" description="This month, refunds subtracted" />
              <CardBody>
                <CategoryBars data={query.data.categorySpending} />
              </CardBody>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
