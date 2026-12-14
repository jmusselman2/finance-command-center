import { HandHeart } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatMonthKeyLong, formatShortDate } from '@shared/dates/calendar';
import { formatMoney } from '@shared/money/cents';
import { formatPercentFromBasisPoints } from '@shared/money/rates';
import { axisMoney, axisMonth, ChartTooltipBox, Legend } from '../components/chart';
import { Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { api, useApi } from '../lib/api';

export function GivingPage() {
  const query = useApi(['giving'], api.giving);
  const data = query.data;
  return (
    <>
      <PageHeader title="Giving" description={data ? `${data.recipient} · ${formatMoney(data.monthlyCommitment)} each month, a fixed priority` : ' '} />
      {query.isPending ? (
        <PageSkeleton panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.months.every((m) => m.primary === 0 && m.other === 0) ? (
        <Card>
          <EmptyState icon={HandHeart} title="No giving recorded yet" body="Gifts categorized as Giving appear here once transactions arrive." />
        </Card>
      ) : (
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Card className="p-6">
              <p className="text-body text-fg-2">This month</p>
              <p className="mt-2 text-section font-semibold text-fg">
                {data.thisMonthStatus === 'complete' ? 'Given in full' : data.thisMonthStatus === 'partial' ? 'Partly given' : 'Not yet given'}
              </p>
              <p className="mt-1 text-caption text-fg-3">
                <Money cents={data.months[data.months.length - 1]?.primary ?? data.monthlyCommitment} tone="plain" /> of <Money cents={data.monthlyCommitment} tone="plain" />
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-body text-fg-2">Year to date</p>
              <Money cents={data.yearToDate} tone="plain" className="mt-2 block text-section font-semibold text-fg" />
              <p className="mt-1 text-caption text-fg-3">
                Commitment to date <Money cents={data.yearToDateCommitted} tone="plain" />
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-body text-fg-2">Share of income</p>
              <p className="mt-2 text-section font-semibold text-fg tabular">{data.percentOfNet === null ? 'Unknown' : `${formatPercentFromBasisPoints(data.percentOfNet)} of net`}</p>
              <p className="mt-1 text-caption text-fg-3">{data.grossIncomeKnown && data.percentOfGross !== null ? `${formatPercentFromBasisPoints(data.percentOfGross)} of gross` : 'Gross income not recorded, so % of gross is unknown'}</p>
            </Card>
          </div>
          <Card>
            <CardHeader title="Monthly giving" description="Against the monthly commitment" />
            <CardBody>
              <Legend items={[{ label: data.recipient, color: 'var(--cat-9)' }, { label: 'Other giving', color: 'var(--cat-12)' }, { label: 'Commitment', color: 'var(--fg-3)', shape: 'line' }]} />
              <div className="mt-4 h-[240px]" role="img" aria-label="Monthly giving compared with the commitment">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.months} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="month" tickFormatter={axisMonth} tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={56} />
                    <ChartTooltip
                      cursor={{ fill: 'var(--hover)' }}
                      content={({ active, payload, label }) =>
                        active && payload?.length ? (
                          <ChartTooltipBox
                            title={formatMonthKeyLong(String(label))}
                            rows={[
                              { label: data.recipient, value: Number((payload[0]?.payload as { primary: number }).primary), color: 'var(--cat-9)' },
                              { label: 'Other giving', value: Number((payload[0]?.payload as { other: number }).other), color: 'var(--cat-12)' },
                            ]}
                          />
                        ) : null
                      }
                    />
                    <ReferenceLine y={data.monthlyCommitment} stroke="var(--fg-3)" strokeDasharray="4 4" />
                    <Bar dataKey="primary" stackId="g" fill="var(--cat-9)" maxBarSize={24} isAnimationActive={false} />
                    <Bar dataKey="other" stackId="g" fill="var(--cat-12)" maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Recent gifts" />
            <CardBody>
              <ul className="flex flex-col">
                {data.recent.map((gift) => (
                  <li key={gift.id} className="flex items-center justify-between gap-4 border-t border-border py-2 text-body first:border-t-0">
                    <span className="text-fg">
                      {gift.payee}
                      <span className="block text-caption text-fg-3">{formatShortDate(gift.date)}</span>
                    </span>
                    <Money cents={gift.amount} tone="plain" />
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
