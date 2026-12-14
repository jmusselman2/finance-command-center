import { ArrowDownRight, ArrowUpRight, CalendarCheck, ClipboardCopy, FileText, Link as LinkIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatLongDate, formatMonthKeyLong, formatShortDate } from '@shared/dates/calendar';
import { formatWeekRange } from '@shared/domain/review';
import { formatMoney, ratioBasisPoints, subCents, type Cents } from '@shared/money/cents';
import { formatPercentFromBasisPoints } from '@shared/money/rates';
import type { WeeklyReview } from '@shared/schemas/api';
import { CategoryChip } from '../components/category';
import { FigureValue, Money, TotalNote } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { Checkbox } from '../components/ui/controls';
import { api, send, useAction, useApi, useMeta } from '../lib/api';
import { cn } from '../lib/cn';
import { useToast } from '../lib/toast';

function VsTypical({ label, amount, typical, inverse }: { label: string; amount: Cents; typical: Cents | null; inverse?: boolean }) {
  const change = typical === null ? null : subCents(amount, typical);
  const pct = typical !== null && typical > 0 && change !== null ? ratioBasisPoints(change, typical) : null;
  const good = change === null ? null : inverse ? change <= 0 : change >= 0;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-body text-fg-2">{label}</p>
      <Money cents={amount} className="text-section font-semibold text-fg" tone="plain" />
      <p className="flex items-center gap-1 text-caption text-fg-3">
        {typical === null ? (
          'No typical week yet'
        ) : (
          <>
            {change !== null && change !== 0 ? (change > 0 ? <ArrowUpRight className={cn('size-3', good ? 'text-positive' : 'text-negative')} aria-hidden /> : <ArrowDownRight className={cn('size-3', good ? 'text-positive' : 'text-negative')} aria-hidden />) : null}
            {pct === null ? 'vs' : `${formatPercentFromBasisPoints(pct, { signed: true })} vs`} typical {formatMoney(typical)}
          </>
        )}
      </p>
    </div>
  );
}

function Actions({ review }: { review: WeeklyReview }) {
  const { notify } = useToast();
  const [actions, setActions] = useState(review.actions);
  useEffect(() => setActions(review.actions), [review.actions]);
  const save = useAction((next: WeeklyReview['actions']) => send('/api/review', 'PUT', { actions: next }), {
    onSuccess: () => undefined,
    onError: (e) => notify('error', e.message),
  });
  const toggle = (id: string, done: boolean) => {
    const next = actions.map((a) => (a.id === id ? { ...a, done } : a));
    setActions(next);
    save.mutate(next);
    if (next.every((a) => a.done)) notify('success', 'Review complete. Balances saved as the baseline for next week.');
  };
  return (
    <ol className="flex flex-col gap-3">
      {actions.map((action, index) => (
        <li key={action.id} className="flex items-start gap-3">
          <span className="flex h-5 items-center">
            <Checkbox id={`action-${action.id}`} checked={action.done} onCheckedChange={(v) => toggle(action.id, v)} />
          </span>
          <label htmlFor={`action-${action.id}`} className={cn('flex-1 text-body', action.done ? 'text-fg-3 line-through' : 'text-fg')}>
            <span className="text-fg-3">{index + 1}. </span>
            {action.label}
          </label>
          <Link to={action.href} className="rounded-sm text-fg-3 hover:text-fg" aria-label={`Open: ${action.label}`}>
            <LinkIcon className="size-4" aria-hidden />
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function ReviewPage() {
  const meta = useMeta();
  const query = useApi(['review'], api.review);
  const { notify } = useToast();
  const copy = async (variant: 'standard' | 'detailed') => {
    try {
      const { markdown } = await api.reviewMarkdown(variant);
      await navigator.clipboard.writeText(markdown);
      notify('success', `Copied the ${variant === 'detailed' ? 'detailed ' : ''}review as Markdown.`);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Copy failed.');
    }
  };
  const review = query.data;
  return (
    <>
      <PageHeader
        title="Weekly Review"
        description={review ? `${formatWeekRange(review.weekStart, review.weekEnd)}${review.lastReview ? ` · last review ended ${formatShortDate(review.lastReview.weekEnd)}` : ' · first review'}` : ' '}
        actions={
          review && meta.data?.mode !== 'empty' ? (
            <>
              {review.significant ? (
                <Button onClick={() => void copy('detailed')}>
                  <FileText aria-hidden />
                  Copy detailed
                </Button>
              ) : null}
              <Button variant="primary" onClick={() => void copy('standard')}>
                <ClipboardCopy aria-hidden />
                Copy as Markdown
              </Button>
            </>
          ) : null
        }
      />
      {query.isPending ? (
        <PageSkeleton kpis={4} panels={2} />
      ) : query.isError || !review ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      )  : meta.data?.mode === 'empty' ? (
        <Card>
          <EmptyState icon={CalendarCheck} title="Nothing to review yet" body="Once accounts are linked, added or imported, this page summarizes each week in about two minutes." action={<Button asChild variant="primary"><Link to="/accounts">Go to Accounts & Sync</Link></Button>} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {review.significant ? (
            <div className="rounded-lg border border-border bg-info-soft px-4 py-3 text-body text-fg lg:col-span-12">
              <span className="font-medium">A detailed review is recommended:</span> {review.significantReasons.join('; ')}.
            </div>
          ) : null}
          <Card className="lg:col-span-8">
            <CardHeader title="This week" description={`Money in and out vs. a typical week (average of the 8 weeks before, irregular income excluded). Transfers ${formatMoney(review.transfersOut)} and loan payments ${formatMoney(review.loanPayments)} are excluded from spending.`} />
            <CardBody className="grid grid-cols-1 gap-6 sm:grid-cols-3">
              <VsTypical label="Money in" amount={review.moneyIn} typical={review.typicalIn} />
              <VsTypical label="Spending" amount={review.moneyOut} typical={review.typicalOut} inverse />
              <div className="flex flex-col gap-1">
                <p className="text-body text-fg-2">Tracked net worth</p>
                <Money cents={review.netWorth.cents} className="text-section font-semibold text-fg" tone="plain" />
                <TotalNote total={review.netWorth} />
              </div>
              {review.irregularIn > 0 ? <p className="text-caption text-fg-3 sm:col-span-3">Money in includes {formatMoney(review.irregularIn)} of irregular income, which is never extrapolated.</p> : null}
            </CardBody>
          </Card>
          <Card className="lg:col-span-4">
            <CardHeader title="Next actions" description="Check them off as you go" />
            <CardBody>
              <Actions review={review} />
            </CardBody>
          </Card>
          <Card className="lg:col-span-4">
            <CardHeader title="Top spends" />
            <CardBody>
              {review.topSpends.length === 0 ? (
                <p className="text-body text-fg-2">No spending this week.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {review.topSpends.map((spend) => (
                    <li key={spend.id} className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <CategoryChip categoryId={spend.categoryId} showName={false} />
                        <div className="min-w-0">
                          <p className="truncate text-body text-fg">{spend.merchant}</p>
                          <p className="text-caption text-fg-3">{formatShortDate(spend.date)}</p>
                        </div>
                      </div>
                      <Money cents={spend.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card className="lg:col-span-4">
            <CardHeader title={`Budget · ${formatMonthKeyLong(review.budget.month)}`} />
            <CardBody className="flex flex-col gap-3">
              <p className="text-body text-fg-2">
                Spent <Money cents={review.budget.spent} tone="plain" className="font-medium text-fg" />
                {review.budget.budget !== null ? (
                  <>
                    {' '}
                    of <Money cents={review.budget.budget} tone="plain" />
                  </>
                ) : (
                  ' (no budget set)'
                )}
              </p>
              {review.budget.overCategories.length === 0 ? (
                <Badge tone="positive" className="self-start">
                  No categories over budget
                </Badge>
              ) : (
                <ul className="flex flex-col gap-2">
                  {review.budget.overCategories.map((c) => (
                    <li key={c.categoryId} className="flex items-center justify-between gap-2 text-body">
                      <CategoryChip categoryId={c.categoryId} />
                      <span className="text-negative tabular">
                        {formatMoney(c.spent)} / {formatMoney(c.available)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card className="lg:col-span-4">
            <CardHeader title="Debt progress" />
            <CardBody className="flex flex-col gap-2">
              <Money cents={review.debt.total.cents} className="text-section font-semibold text-fg" tone="plain" />
              <TotalNote total={review.debt.total} />
              <p className="text-body text-fg-2">
                {review.debt.change === null ? 'No baseline yet' : <><Money cents={review.debt.change} signed tone="plain" className={review.debt.change < 0 ? 'text-positive' : review.debt.change > 0 ? 'text-negative' : ''} /> since {review.lastReview ? 'the last review' : 'the start of the week'}</>}
              </p>
              {review.debt.promo ? (
                <p className="text-body text-fg-2">
                  Promo: <span className="font-medium text-fg">{review.debt.promo.status}</span>
                  {review.debt.promo.requiredPayment !== null ? <> · needs <Money cents={review.debt.promo.requiredPayment} tone="plain" />/mo</> : null}
                </p>
              ) : null}
            </CardBody>
          </Card>
          <Card className="lg:col-span-8">
            <CardHeader title="Balance changes" description={review.lastReview ? `Since the review ending ${formatShortDate(review.lastReview.weekEnd)}` : 'Since the start of this week'} />
            <CardBody>
              <ul className="flex flex-col">
                {review.balanceChanges
                  .filter((b) => b.change === null || b.change !== 0)
                  .map((b) => (
                    <li key={b.accountId} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-t border-border py-2 first:border-t-0 sm:grid-cols-[1fr_160px_120px]">
                      <span className="truncate text-body text-fg">
                        {b.label}
                        {b.side === 'liability' ? <span className="text-caption text-fg-3"> · owed</span> : null}
                      </span>
                      <span className="text-right text-body">
                        <FigureValue figure={b.after} />
                      </span>
                      <span className="col-span-2 text-right text-body sm:col-span-1">{b.change === null ? <span className="text-fg-3">n/a</span> : <Money cents={b.change} signed tone="plain" className={(b.side === 'asset' ? b.change > 0 : b.change < 0) ? 'text-positive' : 'text-negative'} />}</span>
                    </li>
                  ))}
                {review.balanceChanges.every((b) => b.change === 0) ? <li className="text-body text-fg-2">No balances changed.</li> : null}
              </ul>
            </CardBody>
          </Card>
          <Card className="lg:col-span-4">
            <CardHeader title="Data quality" description={`${review.dataQuality.length} issue${review.dataQuality.length === 1 ? '' : 's'}`} />
            <CardBody>
              {review.dataQuality.length === 0 ? (
                <p className="text-body text-fg-2">Everything is fresh and categorized.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {review.dataQuality.map((issue) => (
                    <li key={`${issue.label}-${issue.detail}`} className="text-body">
                      <span className="font-medium text-fg">{issue.label}</span>
                      <span className="block text-caption text-fg-3">{issue.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
              {review.unresolvedQuestions.length > 0 ? (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="text-body font-medium text-fg">Unresolved questions</p>
                  <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-body text-fg-2">
                    {review.unresolvedQuestions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardBody>
          </Card>
          <p className="flex items-center gap-2 text-caption text-fg-3 lg:col-span-12">
            <CalendarCheck className="size-4" aria-hidden />
            Generated {formatLongDate(review.generatedOn)}. The week runs from the configured start day through the most recent week end.
          </p>
        </div>
      )}
    </>
  );
}
