import { HandHeart } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatMonthKeyLong, formatShortDate } from '@shared/dates/calendar';
import { formatMoney } from '@shared/money/cents';
import { formatPercentFromBasisPoints } from '@shared/money/rates';
import type { GivingResponse } from '@shared/schemas/api';
import { axisMoney, axisMonth, ChartTooltipBox, Legend, monthGapNote } from '../components/chart';
import { KnownMoney, Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { api, useApi } from '../lib/api';

export function GivingPage() {
  const query = useApi(['giving'], api.giving);
  const data = query.data;
  const thisMonth = data?.months[data.months.length - 1];
  return (
    <>
      <PageHeader title="Giving" description={data ? `${data.recipient} · ${formatMoney(data.monthlyCommitment)} each month, a fixed priority` : ' '} />
      {query.isPending ? (
        <PageSkeleton panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.yearToDate === null && data.months.every((m) => m.coverage.status === 'none') ? (
        <Card>
          <EmptyState icon={HandHeart} title="Giving is unknown" body="No transactions cover the last 12 months. Link an account or import a file to see your gifts." />
        </Card>
      ) : data.months.every((m) => (m.primary ?? 0) === 0 && (m.other ?? 0) === 0) ? (
        <Card>
          <EmptyState icon={HandHeart} title="No giving recorded yet" body="Gifts categorized as Giving appear here once transactions arrive." />
        </Card>
      ) : (
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Card className="p-6">
              <p className="text-body text-fg-2">This month</p>
              <p className="mt-2 text-section font-semibold text-fg">
                {{ complete: 'Given in full', partial: 'Partly given', not_yet: 'Not yet given', unknown: 'Unknown' }[data.thisMonthStatus]}
              </p>
              <p className="mt-1 text-caption text-fg-3">
                {thisMonth?.primary == null ? (
                  thisMonth?.coverage.note
                ) : (
                  <>
                    <Money cents={thisMonth.primary} tone="plain" /> of <Money cents={data.monthlyCommitment} tone="plain" />
                    {thisMonth.coverage.note ? ` · ${thisMonth.coverage.note}` : ''}
                  </>
                )}
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-body text-fg-2">{data.yearLabel}</p>
              <KnownMoney cents={data.yearToDate} reason="No transactions cover this year." tone="plain" className="mt-2 block text-section font-semibold text-fg" />
              <p className="mt-1 text-caption text-fg-3">
                {data.compared === null ? (
                  'No fully covered month to compare with your commitment'
                ) : data.yearLabel === 'Year to date' ? (
                  <>
                    Commitment to date <Money cents={data.compared.committed} tone="plain" />
                  </>
                ) : (
                  <>
                    Full months only ({data.compared.label}): <Money cents={data.compared.given} tone="plain" /> of <Money cents={data.compared.committed} tone="plain" /> committed
                  </>
                )}
              </p>
            </Card>
            <Card className="p-6">
              <p className="text-body text-fg-2">Share of income</p>
              <p className="mt-2 text-section font-semibold text-fg tabular">{data.percentOfNet === null ? 'Unknown' : `${formatPercentFromBasisPoints(data.percentOfNet)} of net`}</p>
              {data.yearLabel === 'Year to date' ? null : <p className="text-caption text-fg-2">{data.yearLabel}</p>}
              <p className="mt-1 text-caption text-fg-3">{data.grossIncomeKnown && data.percentOfGross !== null ? `${formatPercentFromBasisPoints(data.percentOfGross)} of gross` : 'Gross income not recorded, so % of gross is unknown'}</p>
            </Card>
          </div>
          <Card>
            <CardHeader title="Monthly giving" description={['Against the monthly commitment.', monthGapNote(data.months)].filter((x) => x !== null).join(' ')} />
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
                              { label: data.recipient, value: (payload[0]?.payload as GivingResponse['months'][number]).primary, color: 'var(--cat-9)' },
                              { label: 'Other giving', value: (payload[0]?.payload as GivingResponse['months'][number]).other, color: 'var(--cat-12)' },
                            ]}
                            footer={(payload[0]?.payload as GivingResponse['months'][number]).coverage.note}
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
