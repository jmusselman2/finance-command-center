import { ChevronRight, Waves } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, Layer, Rectangle, ResponsiveContainer, Sankey, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { endOfMonth, formatMonthKeyLong, monthStart } from '@shared/dates/calendar';
import { addCents, cents, compareCents, formatMoney, sumCents, type Cents } from '@shared/money/cents';
import type { CashFlowResponse } from '@shared/schemas/api';
import { categoryColor, CategoryChip, useCategoryLookup } from '../components/category';
import { axisMoney, axisMonth, ChartTooltipBox, Legend, monthGapNote } from '../components/chart';
import { CoverageNote, KnownMoney, Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { Select } from '../components/ui/select';
import { api, useApi } from '../lib/api';

const SANKEY_COLORS: Record<string, string> = {
  source: 'var(--series-income)',
  hub: 'var(--fg-3)',
  giving: 'var(--cat-9)',
  debt: 'var(--fg-2)',
  saved: 'var(--accent)',
};

function useGroupColors(data: CashFlowResponse | undefined) {
  const { get } = useCategoryLookup();
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const group of data?.groups ?? []) map.set(group.name, categoryColor(get(group.categoryIds[0])));
    map.set('Uncategorized', 'var(--fg-3)');
    return map;
  }, [data, get]);
}

interface SankeyNodeProps {
  x: number;
  y: number;
  width: number;
  height: number;
  index: number;
  payload: { name: string; kind: string; groupName: string | null; value: number };
}

function SankeyChart({ data }: { data: CashFlowResponse }) {
  const groupColors = useGroupColors(data);
  const colorFor = (node: { kind: string; groupName: string | null }) => (node.kind === 'spending' ? (groupColors.get(node.groupName ?? '') ?? 'var(--fg-3)') : (SANKEY_COLORS[node.kind] ?? 'var(--fg-3)'));
  const coverage = data.months.find((m) => m.month === data.selectedMonth)?.coverage;
  if (coverage?.status === 'none') return <EmptyState icon={Waves} title="This month is unknown" body={coverage.note ?? 'No transactions cover this month.'} />;
  if (data.sankey.links.length === 0) return <EmptyState icon={Waves} title="No flows this month" body="Income and spending for the selected month will appear here." />;
  const NodeShape = (props: SankeyNodeProps) => {
    const { x, y, width, height, payload } = props;
    // Sources and the hub label to the right of the node; destinations to the left.
    const right = payload.kind !== 'source' && payload.kind !== 'hub';
    return (
      <Layer>
        <Rectangle x={x} y={y} width={width} height={Math.max(height, 2)} fill={colorFor(payload)} radius={2} />
        <text x={right ? x - 8 : x + width + 8} y={y + height / 2} textAnchor={right ? 'end' : 'start'} dominantBaseline="middle" className="fill-[var(--fg)] text-caption">
          {payload.name}
          <tspan className="fill-[var(--fg-3)] tabular" dx={6}>
            {formatMoney(cents(payload.value), { compact: true })}
          </tspan>
        </text>
      </Layer>
    );
  };
  return (
    <div className="h-[420px]" role="img" aria-label={`Flow of money in ${formatMonthKeyLong(data.selectedMonth)}`}>
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={{ nodes: data.sankey.nodes.map((n) => ({ ...n })), links: data.sankey.links.map((l) => ({ ...l })) }}
          nodeWidth={10}
          nodePadding={24}
          margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
          node={(props: unknown) => <NodeShape {...(props as SankeyNodeProps)} />}
          link={{ stroke: 'var(--border-strong)', strokeOpacity: 0.55 }}
          iterations={32}
        >
          <ChartTooltip
            content={({ active, payload }) => {
              const item = payload?.[0]?.payload as { payload?: { source?: { name: string }; target?: { name: string }; name?: string; value?: number } } | undefined;
              const inner = item?.payload;
              if (!active || !inner) return null;
              const title = inner.source && inner.target ? `${inner.source.name} → ${inner.target.name}` : (inner.name ?? '');
              return <ChartTooltipBox title={title} rows={[{ label: 'Amount', value: Number(inner.value ?? 0) }]} />;
            }}
          />
        </Sankey>
      </ResponsiveContainer>
    </div>
  );
}

export function CashFlowPage() {
  const [month, setMonth] = useState<string | null>(null);
  const query = useApi(['cashflow', month], () => api.cashflow(month), { placeholderData: (p) => p });
  const groupColors = useGroupColors(query.data);
  const data = query.data;
  const groupNames = useMemo(() => {
    const totals = new Map<string, Cents>();
    for (const m of data?.months ?? []) for (const [g, v] of Object.entries(m.byGroup)) totals.set(g, addCents(totals.get(g) ?? cents(0), v));
    return [...totals.entries()].sort((a, b) => compareCents(b[1], a[1])).map(([g]) => g);
  }, [data]);
  const selected = data?.months.find((m) => m.month === data.selectedMonth);
  return (
    <>
      <PageHeader
        title="Cash Flow"
        description="Income vs. spending by category group. Transfers, card payments and loan principal are not spending."
        actions={
          data ? (
            <div className="w-48">
              <Select value={data.selectedMonth} onValueChange={setMonth} options={[...data.months].reverse().map((m) => ({ value: m.month, label: formatMonthKeyLong(m.month) }))} ariaLabel="Month" />
            </div>
          ) : null
        }
      />
      {query.isPending ? (
        <PageSkeleton panels={3} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.dataSpan.from === null ? (
        <Card>
          <EmptyState icon={Waves} title="No cash flow yet" body="Once transactions arrive from a linked account or an import, monthly income and spending appear here." action={<Link className="text-accent underline-offset-4 hover:underline" to="/accounts">Link an account</Link>} />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="12 months" description={['Click a month to see its breakdown.', monthGapNote(data.months)].filter((x) => x !== null).join(' ')} />
            <CardBody>
              <Legend items={[{ label: 'Income', color: 'var(--series-income)' }, ...groupNames.map((g) => ({ label: g, color: groupColors.get(g) ?? 'var(--fg-3)' }))]} />
              <div className="mt-4 h-[300px]" role="img" aria-label="Monthly income and spending by group">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.months.map((m) => ({ month: m.month, income: m.income, ...m.byGroup }))}
                    margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
                    onClick={(state: { activeLabel?: string | number } | null) => {
                      if (state?.activeLabel) setMonth(String(state.activeLabel));
                    }}
                  >
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="month" tickFormatter={axisMonth} tickLine={false} axisLine={false} />
                    <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={56} />
                    <ChartTooltip
                      cursor={{ fill: 'var(--hover)' }}
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;
                        const m = data.months.find((x) => x.month === label);
                        if (!m) return null;
                        return (
                          <ChartTooltipBox
                            title={formatMonthKeyLong(m.month)}
                            rows={[{ label: 'Income', value: m.income, color: 'var(--series-income)' }, ...groupNames.filter((g) => (m.byGroup[g] ?? 0) !== 0).map((g) => ({ label: g, value: m.byGroup[g] ?? 0, color: groupColors.get(g) ?? 'var(--fg-3)' }))]}
                            footer={m.net === null ? m.coverage.note : `Net ${formatMoney(m.net)}${m.coverage.note ? `. ${m.coverage.note}` : ''}`}
                          />
                        );
                      }}
                    />
                    <Bar dataKey="income" stackId="in" fill="var(--series-income)" maxBarSize={20} radius={[3, 3, 0, 0]} isAnimationActive={false} cursor="pointer" />
                    {groupNames.map((g, i) => (
                      <Bar key={g} dataKey={g} stackId="out" fill={groupColors.get(g) ?? 'var(--fg-3)'} maxBarSize={20} radius={i === groupNames.length - 1 ? [3, 3, 0, 0] : 0} isAnimationActive={false} cursor="pointer" />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader title={`Where ${formatMonthKeyLong(data.selectedMonth)} went`} description={selected?.coverage.status === 'partial' ? (selected.coverage.note ?? 'Part of the month only.') : 'Income → spending groups, giving, debt payments and savings.'} />
              <CardBody>
                <SankeyChart data={data} />
              </CardBody>
            </Card>
            <Card className="lg:col-span-5">
              <CardHeader title="Breakdown" description="Select a category to see its transactions." />
              <CardBody>
                {selected && selected.coverage.status === 'none' ? (
                  <p className="text-body text-fg-2">{selected.coverage.note}</p>
                ) : selected ? (
                  <div className="flex flex-col gap-4">
                    <CoverageNote coverage={selected.coverage} />
                    <div className="grid grid-cols-3 gap-4">
                      <div>
                        <p className="text-caption text-fg-3">Income</p>
                        <KnownMoney cents={selected.income} reason={selected.coverage.note} className="text-emph font-semibold" tone="plain" />
                      </div>
                      <div>
                        <p className="text-caption text-fg-3">Spending</p>
                        <KnownMoney cents={selected.spending} reason={selected.coverage.note} className="text-emph font-semibold" tone="plain" />
                      </div>
                      <div>
                        <p className="text-caption text-fg-3">Net</p>
                        <KnownMoney cents={selected.net} reason={selected.coverage.note} className="text-emph font-semibold" />
                      </div>
                    </div>
                    {selected.irregularIncome !== null && selected.irregularIncome > 0 ? <p className="text-caption text-fg-3">Income includes {formatMoney(selected.irregularIncome)} irregular (not extrapolated).</p> : null}
                    {data.debtPayments !== null && data.giving !== null ? (
                      <p className="text-caption text-fg-3">
                        Debt payments (loan principal + net card paydown) <span className="tabular">{formatMoney(data.debtPayments)}</span> · Giving <span className="tabular">{formatMoney(data.giving)}</span>
                      </p>
                    ) : null}
                    <ul className="flex flex-col">
                      {data.groups
                        .map((g) => ({ ...g, total: sumCents(g.categoryIds.map((id) => selected.byCategory[id] ?? cents(0))) }))
                        .filter((g) => g.total !== 0)
                        .sort((a, b) => compareCents(b.total, a.total))
                        .map((group) => (
                          <li key={group.name} className="border-t border-border py-2 first:border-t-0">
                            <div className="flex items-center justify-between text-body font-medium text-fg">
                              <span>{group.name}</span>
                              <Money cents={group.total} />
                            </div>
                            <ul className="mt-1 flex flex-col">
                              {group.categoryIds
                                .filter((id) => (selected.byCategory[id] ?? 0) !== 0)
                                .map((id) => (
                                  <li key={id}>
                                    <Link
                                      to={`/transactions?category=${id}&from=${monthStart(data.selectedMonth)}&to=${endOfMonth(monthStart(data.selectedMonth))}`}
                                      className="flex h-8 items-center justify-between gap-2 rounded-sm px-2 text-body text-fg-2 transition-ui hover:bg-hover hover:text-fg"
                                    >
                                      <CategoryChip categoryId={id} />
                                      <span className="flex items-center gap-1">
                                        <Money cents={selected.byCategory[id] ?? cents(0)} />
                                        <ChevronRight className="size-4 text-fg-3" aria-hidden />
                                      </span>
                                    </Link>
                                  </li>
                                ))}
                            </ul>
                          </li>
                        ))}
                      {(selected.byCategory['uncategorized'] ?? 0) !== 0 ? (
                        <li className="border-t border-border py-2">
                          <Link to={`/transactions?category=uncategorized&from=${monthStart(data.selectedMonth)}&to=${endOfMonth(monthStart(data.selectedMonth))}`} className="flex h-8 items-center justify-between rounded-sm px-2 text-body text-fg-2 hover:bg-hover">
                            <span>Uncategorized</span>
                            <Money cents={selected.byCategory['uncategorized'] ?? cents(0)} />
                          </Link>
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
              </CardBody>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
