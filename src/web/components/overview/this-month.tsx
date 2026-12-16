import { Info, Receipt, TriangleAlert } from 'lucide-react';
import { formatMonthKeyLong } from '@shared/dates/calendar';
import { cents, formatMoney, ratioBasisPoints } from '@shared/money/cents';
import { basisPointsToPercent } from '@shared/money/rates';
import type { Overview } from '@shared/schemas/api';
import { monthPaceBar, monthPaceText } from '../../lib/monthPace';
import { cn } from '../../lib/cn';
import { CategoryChip } from '../category';
import { CertainMoney, Money, UnknownValue } from '../money';
import { EmptyState } from '../states';
import { Card, CardBody, CardHeader } from '../ui/card';
import { ProgressBar } from '../ui/controls';
import { Tooltip } from '../ui/tooltip';

const MAX_CATEGORIES = 8;

function CategoryBars({ data }: { data: Overview['categorySpending'] }) {
  const rows = data.slice(0, MAX_CATEGORIES);
  const max = rows[0]?.cents ?? cents(1);
  return (
    <ul className="flex flex-col gap-3" aria-label="Spending by category this month">
      {rows.map((row) => (
        <li key={row.categoryId} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3 text-body">
            <CategoryChip categoryId={row.categoryId === 'uncategorized' ? null : row.categoryId} />
            <Money cents={row.cents} />
          </div>
          <div className="h-2 w-full bg-hover" aria-hidden>
            <div className="h-full bg-accent" style={{ width: `${basisPointsToPercent(ratioBasisPoints(row.cents, max) ?? 0)}%` }} />
          </div>
        </li>
      ))}
      {data.length > rows.length ? <li className="text-caption text-fg-2">+{data.length - rows.length} smaller categories</li> : null}
    </ul>
  );
}

function Spending({ month, categories }: { month: Overview['monthSpending']; categories: Overview['categorySpending'] }) {
  const bar = month.budget !== null && month.coverage.status === 'complete' && month.paceStatus !== 'unknown' ? monthPaceBar(month) : null;
  const over = month.paceStatus === 'over';
  return (
    <CardBody className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p className="text-body text-fg-2">
          {month.spent === null ? <UnknownValue reason={month.coverage.note} className="text-section" /> : (
            <>
              <CertainMoney cents={month.spent} certainty="worked_out" detail="The sum of this month’s spending, less refunds." className="mr-2 text-kpi text-fg" />
              {month.budget !== null && month.budgetedSpent !== null && month.budgetedSpent !== month.spent ? (
                <>
                  <Money cents={month.budgetedSpent} /> in budgeted categories,{' '}
                </>
              ) : null}
              {month.budget === null ? (
                'No budget'
              ) : month.available !== null && month.available !== month.budget ? (
                <>
                  of <Money cents={month.available} /> available (<Money cents={month.budget} /> budget {month.available > month.budget ? 'plus' : 'minus'} rollover)
                </>
              ) : (
                <>
                  of <Money cents={month.budget} /> budget
                </>
              )}
            </>
          )}
        </p>
        {bar ? <ProgressBar valueBps={bar.valueBps} markerBps={bar.markerBps} tone={over ? 'flag' : 'accent'} label="Month-to-date spending against budget" /> : null}
        <p className={cn('flex items-center gap-1 text-caption', over ? 'text-flag' : 'text-fg-2')}>
          {over || month.paceStatus === 'over_pace' ? <TriangleAlert className="size-3" aria-hidden /> : null}
          {monthPaceText(month)}
        </p>
      </div>
      {month.coverage.status === 'none' ? <EmptyState icon={Receipt} title="This month’s spending is unknown" body={month.coverage.note ?? 'No transactions cover this month.'} /> : categories.length === 0 ? <EmptyState icon={Receipt} title="No spending yet this month" body="Category totals appear as transactions post." /> : <CategoryBars data={categories} />}
    </CardBody>
  );
}

export function ThisMonth({ month, categories }: { month: Overview['monthSpending']; categories: Overview['categorySpending'] }) {
  const name = formatMonthKeyLong(month.month).split(' ')[0] ?? '';
  return (
    <Card>
      <CardHeader
        title={`${name} spending`}
        actions={
          <Tooltip
            wide
            side="bottom"
            content={`Spending excludes transfers, card payments and loan principal. Refunds reduce their category. Includes ${formatMoney(month.pendingIncluded)} pending. The marker shows today’s pace: fixed bills as paid, everything else spread evenly over the month.`}
          >
            <button type="button" className="p-1 text-fg-2 transition-ui hover:text-fg" aria-label="How month-to-date spending is calculated">
              <Info className="size-4" aria-hidden />
            </button>
          </Tooltip>
        }
      />
      <Spending month={month} categories={categories} />
    </Card>
  );
}
