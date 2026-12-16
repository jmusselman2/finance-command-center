import { Scale } from 'lucide-react';
import { useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatLongDate, formatMonthShort, formatShortDate, fromDayNumber, monthKey, toDayNumber, type CalendarDate } from '@shared/dates/calendar';
import { negCents, cents } from '@shared/money/cents';
import type { NetWorthResponse } from '@shared/schemas/api';
import type { Total } from '@shared/schemas/primitives';
import { axisMoney, ChartTooltipBox, Legend } from '../components/chart';
import { FigureValue, Money, TotalNote, TotalValue, UnknownValue } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { SegmentedControl } from '../components/ui/controls';
import { api, useApi } from '../lib/api';

const GROUPS = [
  { key: 'cash', label: 'Cash', color: 'var(--cat-2)', side: 'asset' },
  { key: 'investments', label: 'Investments', color: 'var(--cat-5)', side: 'asset' },
  { key: 'retirement', label: 'Retirement', color: 'var(--cat-0)', side: 'asset' },
  { key: 'crypto', label: 'Crypto', color: 'var(--cat-1)', side: 'asset' },
  { key: 'other_assets', label: 'Other assets', color: 'var(--cat-13)', side: 'asset' },
  { key: 'cards', label: 'Cards & lines', color: 'var(--cat-8)', side: 'liability' },
  { key: 'loans', label: 'Loans', color: 'var(--cat-3)', side: 'liability' },
  { key: 'other_liabilities', label: 'Other liabilities', color: 'var(--cat-12)', side: 'liability' },
] as const;

const GROUP_LABEL: Record<string, string> = Object.fromEntries<string>([...GROUPS.map((g): [string, string] => [g.key, g.label]), ['margin', 'Margin']]);

function pointNote(point: NetWorthResponse['series'][number]): string {
  return [
    point.unknownCount > 0 ? `Excludes ${point.unknownCount} unknown balance${point.unknownCount === 1 ? '' : 's'}` : '',
    point.untrackedCount > 0 ? `${point.untrackedCount} account${point.untrackedCount === 1 ? '' : 's'} not tracked yet` : '',
  ]
    .filter((part) => part !== '')
    .join('. ');
}

function Chart({ data }: { data: NetWorthResponse }) {
  const untracked = data.series.some((p) => p.untrackedCount > 0);
  const spansMonths = data.series.length >= 4 && data.series.every((p, i) => i === 0 || monthKey(p.date) !== monthKey(data.series[i - 1]?.date ?? p.date));
  const rows = data.series.map((p) => {
    const row: Record<string, number | string> = { day: toDayNumber(p.date), net: p.net };
    for (const g of GROUPS) row[g.key] = g.side === 'asset' ? (p.groups[g.key] ?? 0) : negCents(p.groups[g.key] ?? cents(0));
    return row;
  });
  const used = GROUPS.filter((g) => data.series.some((p) => (p.groups[g.key] ?? 0) !== 0));
  return (
    <div>
      <Legend items={[...used.map((g) => ({ label: g.label, color: g.color })), { label: 'Net worth', color: 'var(--series-net)', shape: 'line' as const }]} />
      <div className="mt-4 h-[320px]" role="img" aria-label="Assets above zero and liabilities below zero over time, with net worth line">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }} stackOffset="sign">
            <CartesianGrid vertical={false} />
            {/* A real time scale: points are recorded on uneven dates, and even spacing would distort the slope. */}
            <XAxis
              dataKey="day"
              type="number"
              scale="linear"
              domain={['dataMin', 'dataMax']}
              ticks={rows.map((row) => Number(row['day']))}
              tickFormatter={(day: number) => (spansMonths ? formatMonthShort(monthKey(fromDayNumber(day))) : formatShortDate(fromDayNumber(day)))}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
            />
            <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={64} />
            <ChartTooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const point = data.series.find((p) => toDayNumber(p.date) === Number(label));
                if (!point) return null;
                return (
                  <ChartTooltipBox
                    title={formatLongDate(point.date)}
                    rows={[{ label: 'Assets', value: point.assets }, { label: 'Liabilities', value: point.liabilities }, { label: 'Net worth', value: point.net, color: 'var(--series-net)' }]}
                    {...(pointNote(point) ? { footer: pointNote(point) } : {})}
                  />
                );
              }}
            />
            {used.map((g) => (
              <Area key={g.key} type="monotone" dataKey={g.key} stackId="nw" stroke={g.color} fill={g.color} fillOpacity={0.3} strokeWidth={1} isAnimationActive={false} />
            ))}
            <Line type="monotone" dataKey="net" stroke="var(--series-net)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {untracked ? <p className="mt-2 text-caption text-fg-2">Some accounts were added later. Part of the rise or fall is accounts being added, not money gained or lost.</p> : null}
      {data.mode === 'gross' ? <p className="mt-2 text-caption text-fg-2">History is shown net of margin; holdings history isn’t stored. Net worth is identical in both views.</p> : null}
    </div>
  );
}

/** Assets minus liabilities, with everything either side left out or had doubts about. */
function netTotal(data: NetWorthResponse): Total {
  const { assets, liabilities } = data;
  return {
    cents: data.net,
    unknownCount: assets.unknownCount + liabilities.unknownCount,
    staleCount: assets.staleCount + liabilities.staleCount,
    inferredCount: assets.inferredCount + liabilities.inferredCount,
    unknownLabels: [...assets.unknownLabels, ...liabilities.unknownLabels],
  };
}

function ChangeCell({ value, end }: { value: NetWorthResponse['rows'][number]['change1m']; end: CalendarDate | null }) {
  if (value === null) return <span className="text-fg-2">—</span>;
  return (
    <span>
      <Money cents={value} signed className={value === 0 ? 'text-fg-2' : 'text-fg'} />
      {end ? <span className="block text-caption whitespace-nowrap text-fg-2">to {formatShortDate(end)}</span> : null}
    </span>
  );
}

export function NetWorthPage() {
  const [mode, setMode] = useState<'net' | 'gross'>('net');
  const query = useApi(['networth', mode], () => api.networth(mode), { placeholderData: (p) => p });
  const data = query.data;
  return (
    <>
      <PageHeader
        title="Net Worth"
        description="Built from balance snapshots taken on every sync and manual update."
        actions={<SegmentedControl ariaLabel="Margin presentation" value={mode} onValueChange={setMode} options={[{ value: 'net', label: 'Net of margin' }, { value: 'gross', label: 'Gross' }]} />}
      />
      {query.isPending ? (
        <PageSkeleton kpis={0} panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.rows.length === 0 && data.unvalued.length === 0 ? (
        <Card>
          <EmptyState icon={Scale} title="No balances yet" body="Link accounts or enter manual balances to build your net worth." />
        </Card>
      ) : (
        <div className="flex flex-col gap-12">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            {[
              { label: 'Tracked net worth', total: netTotal(data) },
              { label: 'Assets', total: data.assets },
              { label: 'Liabilities', total: data.liabilities },
            ].map((tile) => (
              <Card key={tile.label}>
                <p className="text-body text-fg-2">{tile.label}</p>
                <p className="mt-2 text-kpi font-semibold"><TotalValue total={tile.total} /></p>
                <div className="mt-1 min-h-4">
                  {tile.label === 'Tracked net worth' && tile.total.unknownCount === 0 ? <span className="mr-2 text-caption text-fg-2">All balances known</span> : null}
                  <TotalNote total={tile.total} />
                </div>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader title="Assets and liabilities over time" />
            <CardBody>{data.series.length > 1 ? <Chart data={data} /> : <EmptyState icon={Scale} title="Not enough history" body="The chart fills in as balances are snapshotted over time." />}</CardBody>
          </Card>
          <Card>
            <CardHeader title="By account" description={mode === 'gross' ? 'Gross view: brokerage holdings shown gross with margin as a separate liability.' : 'Net view: margin is inside brokerage equity.'} />
            <CardBody className="-mx-3 overflow-x-auto">
              <table className="table-bands w-full min-w-[760px] text-body">
                <caption className="sr-only">Balances by account</caption>
                <thead>
                  <tr className="text-caption text-fg-2">
                    <th scope="col" className="py-2 text-left font-medium">Account</th>
                    <th scope="col" className="py-2 text-left font-medium">Type</th>
                    <th scope="col" className="py-2 text-right font-medium">Balance</th>
                    <th scope="col" className="py-2 text-right font-medium">1 month</th>
                    <th scope="col" className="py-2 text-right font-medium">3 months</th>
                    <th scope="col" className="py-2 text-right font-medium">1 year</th>
                  </tr>
                </thead>
                {(['asset', 'liability'] as const).map((side) => (
                  <tbody key={side}>
                    <tr>
                      <th scope="rowgroup" colSpan={6} className="pt-4 pb-2 text-left text-caption font-medium text-fg-2">
                        {side === 'asset' ? 'Assets' : 'Liabilities (amount owed)'}
                      </th>
                    </tr>
                    {data.rows
                      .filter((r) => r.side === side)
                      .map((row) => (
                        <tr key={`${row.accountId}-${row.isMarginLine ? 'm' : 'a'}`}>
                          <td className="py-2 pr-4 text-fg">{row.label}</td>
                          <td className="py-2 text-fg-2">{GROUP_LABEL[row.group] ?? row.group}</td>
                          <td className="py-2 text-right"><FigureValue figure={row.figure} /></td>
                          <td className="py-2 text-right"><ChangeCell value={row.change1m} end={row.changesEnd} /></td>
                          <td className="py-2 text-right"><ChangeCell value={row.change3m} end={row.changesEnd} /></td>
                          <td className="py-2 text-right"><ChangeCell value={row.change1y} end={row.changesEnd} /></td>
                        </tr>
                      ))}
                  </tbody>
                ))}
              </table>
            </CardBody>
          </Card>
          {data.unvalued.length > 0 || data.excluded.length > 0 ? (
            <Card>
              <CardHeader title="Not in the total" description="Visible so nothing is silently dropped." />
              <CardBody className="flex flex-col gap-2">
                {data.unvalued.map((u) => (
                  <div key={u.accountId} className="flex items-start justify-between gap-4 py-2 text-body">
                    <div>
                      <p className="text-fg">{u.label}</p>
                      <p className="text-caption text-fg-2">{u.reason}</p>
                    </div>
                    <span className="shrink-0 text-caption"><UnknownValue reason={u.reason} /> {u.side === 'asset' ? 'value' : 'balance'}</span>
                  </div>
                ))}
                {data.excluded.map((x) => (
                  <div key={x.accountId} className="flex items-start justify-between gap-4 py-2 text-body">
                    <p className="text-fg">{x.label}</p>
                    <span className="text-fg-2">{x.reason}</span>
                  </div>
                ))}
              </CardBody>
            </Card>
          ) : null}
        </div>
      )}
    </>
  );
}
