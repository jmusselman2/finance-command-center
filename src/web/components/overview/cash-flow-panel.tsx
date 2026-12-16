import { Link } from 'react-router';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatMonthKeyLong } from '@shared/dates/calendar';
import { formatMoney } from '@shared/money/cents';
import type { Overview } from '@shared/schemas/api';
import { axisMoney, axisMonth, ChartTooltipBox, Legend, monthGapNote } from '../chart';
import { Button } from '../ui/button';
import { Card, CardBody, CardHeader } from '../ui/card';

function CashFlowChart({ months }: { months: Overview['cashFlow'] }) {
  const rows = months.map((m) => ({ month: m.month, income: m.income, spending: m.spending, net: m.net, irregular: m.irregularIncome, note: m.coverage.note }));
  const gapNote = months.every((m) => m.coverage.status === 'none') ? 'No transactions yet.' : monthGapNote(months);
  return (
    <div>
      {gapNote ? <p className="mb-2 text-caption text-fg-2">{gapNote}</p> : null}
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
                    {...(row.note ? { footer: row.note } : row.irregular !== null && row.irregular > 0 ? { footer: `Includes ${formatMoney(row.irregular)} irregular income` } : {})}
                  />
                );
              }}
            />
            <Bar dataKey="income" fill="var(--series-income)" maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="spending" fill="var(--series-spending)" maxBarSize={18} isAnimationActive={false} />
            <Line dataKey="net" stroke="var(--series-net)" strokeWidth={2} dot={false} type="monotone" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function CashFlowPanel({ months }: { months: Overview['cashFlow'] }) {
  return (
    <Card>
      <CardHeader
        title="Cash flow"
        description="Last 12 months. Transfers and loan principal are excluded."
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link to="/cash-flow">Details</Link>
          </Button>
        }
      />
      <CardBody>
        <CashFlowChart months={months} />
      </CardBody>
    </Card>
  );
}
