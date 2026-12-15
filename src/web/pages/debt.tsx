import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, ChevronDown, CreditCard, Info, Landmark } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { formatLongDate, formatMonthKey, formatMonthKeyLong, formatShortDate } from '@shared/dates/calendar';
import { centsToDecimalString, cents, formatMoney, parseMoney, tryParseMoney, type Cents } from '@shared/money/cents';
import { formatRate, parseRate } from '@shared/money/rates';
import type { AmortizationDto, DebtCard, DebtResponse, PayoffResponse, PromoTrackerDto } from '@shared/schemas/api';
import { axisMoney, axisMonth, ChartTooltipBox, Legend } from '../components/chart';
import { FigureValue, Money, RateValue, TotalNote, UnknownValue } from '../components/money';
import { PageHeader, StatRow } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { SegmentedControl, Slider } from '../components/ui/controls';
import { Field, Input } from '../components/ui/input';
import { api, useApi } from '../lib/api';
import { cn } from '../lib/cn';

const STATUS: Record<PromoTrackerDto['status'], { label: string; tone: 'positive' | 'warning' | 'negative' | 'neutral' }> = {
  on_track: { label: 'On track', tone: 'positive' },
  at_risk: { label: 'At risk', tone: 'warning' },
  will_miss: { label: 'Will miss', tone: 'negative' },
  expired: { label: 'Expired', tone: 'negative' },
  paid_off: { label: 'Paid off', tone: 'positive' },
  insufficient_history: { label: 'Not enough history', tone: 'neutral' },
  unknown: { label: 'Needs data', tone: 'neutral' },
};

const DEBT_COLORS = ['var(--cat-0)', 'var(--cat-3)', 'var(--cat-4)', 'var(--cat-5)', 'var(--cat-6)', 'var(--cat-1)', 'var(--cat-10)', 'var(--cat-11)'];

function PromoTracker({ promo }: { promo: PromoTrackerDto }) {
  const status = STATUS[promo.status];
  return (
    <Card className="overflow-hidden" id="promo">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div>
          <p className="text-caption font-medium text-fg-3">Promotional balance · {formatRate(promo.rate)} {promo.kind === 'balance_transfer' ? 'balance transfer' : 'purchase promo'}</p>
          <h2 className="mt-1 text-section font-semibold text-fg">{promo.accountLabel}</h2>
        </div>
        <Badge tone={status.tone} className="h-7 px-3 text-body">
          {status.tone === 'negative' || status.tone === 'warning' ? <AlertTriangle aria-hidden /> : null}
          {status.label}
          {promo.shortfall > 0 && promo.status !== 'unknown' ? ` · short ${formatMoney(promo.shortfall)}` : ''}
        </Badge>
      </div>
      <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12">
        <div className="flex flex-col gap-2 lg:col-span-4">
          <p className="text-body text-fg-2">Required payment</p>
          {promo.requiredPayment === null ? (
            <UnknownValue reason={promo.status === 'unknown' ? (promo.dueDayKnown ? 'The promo balance is unknown.' : 'Add the statement due day to count the payments left.') : 'No payments remain before the promo ends.'} className="text-kpi font-semibold" />
          ) : (
            <p className="text-kpi font-semibold text-fg">
              <Money cents={promo.requiredPayment} tone="plain" />
              <span className="text-emph font-normal text-fg-2"> /month</span>
            </p>
          )}
          <p className="text-body text-fg-2">
            {promo.paymentsRemaining > 0 ? (
              <>
                {promo.paymentsRemaining} payment{promo.paymentsRemaining === 1 ? '' : 's'} left ({formatShortDate(promo.dueDatesRemaining[0] ?? promo.expiresOn)} – {formatShortDate(promo.dueDatesRemaining[promo.dueDatesRemaining.length - 1] ?? promo.expiresOn)}) · remaining ÷ payments, rounded up
              </>
            ) : (
              'No statement due dates remain before expiry.'
            )}
          </p>
          {promo.dueDayInferred ? (
            <p className="flex items-center gap-1 text-caption text-warning">
              <Info className="size-3" aria-hidden />
              Due day is inferred. Confirm it on your statement.
            </p>
          ) : null}
        </div>
        <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 lg:col-span-8">
          <StatRow label="Expires" value={<span className="tabular">{formatLongDate(promo.expiresOn)}</span>} hint={promo.daysLeft >= 0 ? `${promo.daysLeft} days left` : `${-promo.daysLeft} days ago`} />
          <StatRow label="Remaining promo balance" value={<FigureValue figure={promo.remaining} />} hint={promo.remaining.provenance?.confidence === 'inferred' ? 'Estimated from the card balance' : undefined} />
          <StatRow label="Total card balance" value={<FigureValue figure={promo.totalCardBalance} />} hint={`Original ${formatMoney(promo.originalAmount)} + ${formatMoney(promo.fee)} fee`} />
          <StatRow label="Recent average payment" value={promo.recentAveragePayment === null ? <UnknownValue reason={`Needs 2 fully covered months of this card’s transactions; has ${promo.historyMonths}.`} /> : <Money cents={promo.recentAveragePayment} tone="plain" />} hint={promo.recentAveragePayment === null ? 'Not enough history' : `Last ${promo.historyMonths} full months`} />
          <StatRow label="Recent new purchases" value={promo.recentAveragePurchases === null ? <span className="text-fg-3">—</span> : <Money cents={promo.recentAveragePurchases} tone="plain" />} hint="Average per month on this card" />
          <StatRow label="Effective paydown" value={promo.effectivePromoPaydown === null ? <span className="text-fg-3">—</span> : <Money cents={promo.effectivePromoPaydown} tone="plain" />} hint="Payment minus new purchases" />
          <StatRow label="Projected at expiry" value={promo.projectedBalanceAtExpiry === null ? <span className="text-fg-3">—</span> : <Money cents={promo.projectedBalanceAtExpiry} tone="plain" className={promo.projectedBalanceAtExpiry > 0 ? 'text-negative' : 'text-positive'} />} hint="At the recent paydown pace" />
          <StatRow label="APR after promo" value={<RateValue rate={promo.postPromoApr} />} />
        </dl>
      </div>
      {promo.hasNewPurchases ? (
        <div className="flex gap-3 border-t border-border bg-warning-soft px-6 py-4 text-body text-fg" role="note">
          <span className="flex h-5 items-center text-warning">
            <AlertTriangle className="size-4" aria-hidden />
          </span>
          <p>
            <span className="font-medium">This card also carries new purchases.</span> Purchases may accrue interest at the purchase APR while a balance carries, and under the CARD Act payments above the minimum generally go to the highest-APR balance first, so they pay down purchases before the promo balance. Check your card’s terms.
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function DebtCardView({ card }: { card: DebtCard }) {
  const Icon = card.kind === 'loan' ? Landmark : CreditCard;
  return (
    <Card className="flex flex-col p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-hover text-fg-2">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate text-body font-medium text-fg">{card.name}</p>
            <p className="truncate text-caption text-fg-3">
              {card.institutionName}
              {card.mask ? ` ••${card.mask}` : ''}
            </p>
          </div>
        </div>
        {card.kind === 'margin' ? <Badge tone="info">Margin</Badge> : card.isPaidInFull ? <Badge tone="positive">Paid in full</Badge> : card.hasPromo ? <Badge tone="accent">Promo</Badge> : card.isPlaceholder ? <Badge tone="warning">Unconfirmed</Badge> : null}
      </div>
      <div className="mt-4">
        <FigureValue figure={card.balance} badge="below" className="items-start text-section font-semibold" />
      </div>
      <dl className="mt-4 flex flex-col">
        <StatRow label={card.kind === 'margin' ? 'Margin rate' : 'APR'} value={<RateValue rate={card.apr} />} />
        <StatRow label={card.payment.label === 'No fixed payment' ? 'Payment' : `Payment (${card.payment.label.toLowerCase()})`} value={card.payment.amount === null ? <span className="text-fg-3">{card.kind === 'margin' ? 'None' : 'Not set'}</span> : <Money cents={card.payment.amount} tone="plain" />} />
        <StatRow label={card.dueLabel} value={card.dueDate ? <span className="tabular">{formatShortDate(card.dueDate)}</span> : <span className="text-fg-3">—</span>} />
        <StatRow label="Payoff at this payment" value={card.payoffDate ? <span className="tabular">{card.payoffDate}</span> : <span className="text-fg-3">{card.payoffNote ?? '—'}</span>} />
        {card.creditLimit !== null ? <StatRow label="Credit limit" value={<Money cents={card.creditLimit} tone="plain" />} /> : null}
      </dl>
      {card.apr.status === 'conflict' || card.isPlaceholder || card.balance.status === 'unknown' ? (
        <div className="mt-4 flex justify-end">
          <Button asChild size="sm">
            <Link to={`/accounts?account=${card.accountId}`}>{card.apr.status === 'conflict' ? 'Resolve conflict' : card.isPlaceholder ? 'Confirm or delete' : 'Enter balance'}</Link>
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Planner({ data }: { data: DebtResponse }) {
  const [strategy, setStrategy] = useState<'avalanche' | 'snowball' | 'custom'>('avalanche');
  const [extra, setExtra] = useState<Cents>(cents(20000));
  const [extraText, setExtraText] = useState('200.00');
  const [assumedApr, setAssumedApr] = useState(formatRate(data.planner.assumedPostPromoApr).replace('%', ''));
  const [order, setOrder] = useState<string[]>(() => data.planner.debts.map((d) => d.id));
  const [result, setResult] = useState<PayoffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const aprValid = (() => {
    try {
      parseRate(assumedApr);
      return true;
    } catch {
      return false;
    }
  })();
  useEffect(() => {
    if (!aprValid || data.planner.debts.length === 0) return;
    const handle = window.setTimeout(() => {
      api
        .payoff({ strategy, extraMonthly: centsToDecimalString(extra), customOrder: order, assumedPostPromoAprBps: parseRate(assumedApr) })
        .then((r) => {
          setResult(r);
          setError(null);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Planner failed.'));
    }, 150);
    return () => window.clearTimeout(handle);
  }, [strategy, extra, order, assumedApr, aprValid, data.planner.debts.length]);
  const selected = result?.results.find((r) => r.strategy === strategy);
  const debts = data.planner.debts;
  const omitted = data.planner.excluded.filter((x) => !x.intentional);
  const intentional = data.planner.excluded.filter((x) => x.intentional);
  const chartRows = useMemo(() => (selected?.series ?? []).map((p) => ({ month: p.month, ...p.balances })), [selected]);
  if (debts.length === 0) {
    return <EmptyState icon={CalendarClock} title="Nothing to plan yet" body={omitted.length > 0 ? `Missing information for: ${omitted.map((x) => `${x.label} (${x.reason.replace(/\.$/u, '').toLowerCase()})`).join(', ')}.` : 'No carried balances with a known rate and payment. Paid-in-full cards and margin are excluded.'} />;
  }
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="flex flex-col gap-6 lg:col-span-4">
        <SegmentedControl
          ariaLabel="Strategy"
          value={strategy}
          onValueChange={setStrategy}
          options={[
            { value: 'avalanche', label: 'Avalanche' },
            { value: 'snowball', label: 'Snowball' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        <p className="text-caption text-fg-3">
          {strategy === 'avalanche' ? 'Extra money goes to the highest current rate first.' : strategy === 'snowball' ? 'Extra money goes to the smallest balance first.' : 'Extra money follows your order below.'} Minimums from paid-off debts roll into the next one.
        </p>
        <Field label="Extra per month" htmlFor="extra" {...(tryParseMoney(extraText) === null ? { error: 'Enter an amount' } : {})}>
          <div className="flex items-center gap-3">
            <Slider id="extra-slider" ariaLabel="Extra monthly payment" value={extra} min={0} max={200000} step={2500} onValueChange={(v) => { const value = cents(v); setExtra(value); setExtraText(centsToDecimalString(value)); }} />
            <Input
              id="extra"
              value={extraText}
              onChange={(e) => {
                setExtraText(e.target.value);
                const parsed = tryParseMoney(e.target.value);
                if (parsed !== null && parsed >= 0 && parsed <= parseMoney('100000')) setExtra(parsed);
              }}
              inputMode="decimal"
              className="w-28 text-right tabular"
            />
          </div>
        </Field>
        <Field label="Assumed APR after promo" htmlFor="assumed-apr" hint="Used only where the real rate is unknown. Labelled as an assumption." {...(aprValid ? {} : { error: 'Enter a rate like 24.99' })}>
          <Input id="assumed-apr" value={assumedApr} onChange={(e) => setAssumedApr(e.target.value)} inputMode="decimal" className="w-28 text-right tabular" />
        </Field>
        {strategy === 'custom' ? (
          <div className="flex flex-col gap-2">
            <p className="text-body font-medium text-fg">Payoff order</p>
            <ol className="flex flex-col gap-1">
              {order.map((id, index) => {
                const debt = debts.find((d) => d.id === id);
                if (!debt) return null;
                return (
                  <li key={id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-body">
                    <span className="w-4 text-fg-3 tabular">{index + 1}</span>
                    <span className="flex-1 truncate">{debt.name}</span>
                    <Button variant="ghost" size="icon-sm" aria-label={`Move ${debt.name} up`} disabled={index === 0} onClick={() => setOrder((o) => { const n = [...o]; [n[index - 1], n[index]] = [n[index] ?? '', n[index - 1] ?? '']; return n; })}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Move ${debt.name} down`} disabled={index === order.length - 1} onClick={() => setOrder((o) => { const n = [...o]; [n[index + 1], n[index]] = [n[index] ?? '', n[index + 1] ?? '']; return n; })}>
                      <ArrowDown aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}
        <div className="flex flex-col gap-1 text-caption text-fg-3">
          <p className="font-medium text-fg-2">Included</p>
          {debts.map((d) => (
            <p key={d.id}>
              {d.name}: {formatMoney(d.balance)} at {formatRate(d.apr)}
              {d.aprNote ? ` (${d.aprNote})` : ''}
            </p>
          ))}
          {intentional.length > 0 ? <p className="mt-2 font-medium text-fg-2">Doesn’t need a plan</p> : null}
          {intentional.map((x) => (
            <p key={x.label}>
              {x.label}: {x.reason}
            </p>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-6 lg:col-span-8">
        {error ? <p className="text-body text-negative">{error}</p> : null}
        {omitted.length > 0 ? (
          <div className="rounded-md border border-border bg-warning-soft px-4 py-3 text-body text-fg" role="note">
            <p className="font-medium">These results leave out {omitted.length === 1 ? 'a debt' : `${omitted.length} debts`}, so they are not a debt-free date.</p>
            <ul className="mt-2 flex flex-col gap-1">
              {omitted.map((x) => (
                <li key={x.accountId}>
                  <Link className="underline underline-offset-4" to={`/accounts?account=${x.accountId}`}>
                    {x.label}
                  </Link>
                  : {x.balance === null ? '' : `${formatMoney(x.balance)}. `}
                  {x.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-body">
            <caption className="sr-only">Strategy comparison</caption>
            <thead>
              <tr className="text-caption text-fg-3">
                <th scope="col" className="py-2 text-left font-medium">Strategy</th>
                <th scope="col" className="py-2 text-right font-medium">Total interest</th>
                <th scope="col" className="py-2 text-right font-medium">{omitted.length > 0 ? 'Included debts paid off' : 'Debt-free'}</th>
                <th scope="col" className="py-2 text-right font-medium">Total paid</th>
              </tr>
            </thead>
            <tbody>
              {(result?.results ?? []).map((r) => (
                <tr key={r.strategy} className={cn('border-t border-border', r.strategy === strategy && 'bg-accent-soft')}>
                  <th scope="row" className="py-2 pl-2 text-left font-medium capitalize text-fg">{r.strategy}</th>
                  <td className="py-2 text-right"><Money cents={r.totalInterest} tone="plain" /></td>
                  <td className="py-2 text-right tabular">{r.neverPaysOff ? <span className="text-negative">Not within 50 years</span> : r.debtFreeMonth ? formatMonthKey(r.debtFreeMonth) : '—'}</td>
                  <td className="py-2 pr-2 text-right"><Money cents={r.totalPaid} tone="plain" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <Legend items={debts.map((d, i) => ({ label: d.name, color: DEBT_COLORS[i % DEBT_COLORS.length] ?? 'var(--fg-3)' }))} />
          <div className="mt-4 h-[280px]" role="img" aria-label="Balances over time for the selected strategy">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartRows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="month" tickFormatter={(m: string) => (m.endsWith('-01') ? m.slice(0, 4) : axisMonth(m))} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tickFormatter={axisMoney} tickLine={false} axisLine={false} width={56} />
                <ChartTooltip
                  content={({ active, payload, label }) =>
                    active && payload?.length ? (
                      <ChartTooltipBox title={formatMonthKey(String(label))} rows={debts.map((d, i) => ({ label: d.name, value: Number((payload[0]?.payload as Record<string, number> | undefined)?.[d.id] ?? 0), color: DEBT_COLORS[i % DEBT_COLORS.length] ?? 'var(--fg-3)' }))} />
                    ) : null
                  }
                />
                {debts.map((d, i) => (
                  <Area key={d.id} type="monotone" dataKey={d.id} stackId="1" stroke={DEBT_COLORS[i % DEBT_COLORS.length]} fill={DEBT_COLORS[i % DEBT_COLORS.length]} fillOpacity={0.35} isAnimationActive={false} />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

function Amortization({ schedule }: { schedule: AmortizationDto }) {
  return (
    <details className="group rounded-md border border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3">
        <div>
          <p className="text-body font-medium text-fg">{schedule.label}</p>
          <p className="text-caption text-fg-3">
            {schedule.ok && schedule.payoffDate && schedule.totalInterest !== null
              ? `Paid off ${formatMonthKeyLong(schedule.payoffDate.slice(0, 7))} · ${formatMoney(schedule.totalInterest)} interest at ${schedule.rateUsed === null ? '—' : formatRate(schedule.rateUsed)}`
              : schedule.message}
          </p>
          {schedule.rateNote ? <p className="text-caption text-warning">{schedule.rateNote}</p> : null}
        </div>
        <ChevronDown className="size-4 text-fg-3 transition-ui group-open:rotate-180" aria-hidden />
      </summary>
      {schedule.ok ? (
        <div className="max-h-[360px] overflow-auto border-t border-border">
          <table className="w-full text-body">
            <caption className="sr-only">Amortization schedule for {schedule.label}</caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="text-caption text-fg-3">
                <th scope="col" className="px-4 py-2 text-left font-medium">#</th>
                <th scope="col" className="px-4 py-2 text-left font-medium">Date</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Payment</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Interest</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Principal</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {schedule.rows.map((row) => (
                <tr key={row.number} className="border-t border-border">
                  <td className="px-4 py-2 text-fg-3 tabular">{row.number}</td>
                  <td className="px-4 py-2 tabular">{formatShortDate(row.date)}, {row.date.slice(0, 4)}</td>
                  <td className="px-4 py-2 text-right"><Money cents={row.payment} tone="plain" /></td>
                  <td className="px-4 py-2 text-right"><Money cents={row.interest} tone="plain" /></td>
                  <td className="px-4 py-2 text-right"><Money cents={row.principal} tone="plain" /></td>
                  <td className="px-4 py-2 text-right"><Money cents={row.balance} tone="plain" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  );
}

export function DebtPage() {
  const query = useApi(['debt'], api.debt);
  const [view, setView] = useState<'net' | 'gross'>('net');
  const data = query.data;
  const cards = data?.cards.filter((c) => view === 'gross' || c.kind !== 'margin') ?? [];
  const total = view === 'gross' ? data?.totals.gross : data?.totals.net;
  return (
    <>
      <PageHeader
        title="Debt"
        description={
          total ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>
                Total owed <Money cents={total.cents} tone="plain" className="font-medium text-fg" />
              </span>
              <TotalNote total={total} />
            </span>
          ) : (
            ' '
          )
        }
        actions={
          <SegmentedControl
            ariaLabel="Debt view"
            value={view}
            onValueChange={setView}
            options={[
              { value: 'net', label: 'Net of margin' },
              { value: 'gross', label: 'Gross (with margin)' },
            ]}
          />
        }
      />
      {query.isPending ? (
        <PageSkeleton panels={3} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.cards.length === 0 ? (
        <Card>
          <EmptyState icon={CreditCard} title="No debts tracked" body="Cards and loans appear here when you link them or add them as manual accounts." action={<Button asChild variant="primary"><Link to="/accounts">Go to Accounts & Sync</Link></Button>} />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {data.promos.map((promo) => (
            <PromoTracker key={promo.promoId} promo={promo} />
          ))}
          {view === 'gross' && data.totals.margin > 0 ? (
            <p className="text-body text-fg-2">Gross view adds margin of <Money cents={data.totals.margin} tone="plain" /> as a debt line. Net worth does not change: margin is already inside brokerage equity.</p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <DebtCardView key={`${card.accountId}-${card.kind}`} card={card} />
            ))}
          </div>
          <Card>
            <CardHeader title="Payoff planner" description="Compare strategies. Promo balances switch to their post-promo rate at expiry." />
            <CardBody>
              <Planner data={data} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Amortization schedules" description="Monthly interest is posted at APR ÷ 12, rounded half-even to the cent." />
            <CardBody className="flex flex-col gap-3">
              {data.amortizations.length === 0 ? <p className="text-body text-fg-2">No installment loans.</p> : data.amortizations.map((a) => <Amortization key={a.accountId} schedule={a} />)}
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
