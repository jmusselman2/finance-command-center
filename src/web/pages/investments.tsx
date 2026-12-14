import { ChartNoAxesCombined, Scale } from 'lucide-react';
import { formatShortDate } from '@shared/dates/calendar';
import { ratioBasisPoints, sumCents, cents } from '@shared/money/cents';
import { formatPercentFromBasisPoints } from '@shared/money/rates';
import type { InvestmentAccountDto } from '@shared/schemas/api';
import { FigureValue, Money, RateValue, TotalNote } from '../components/money';
import { PageHeader, StatRow } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { ProgressBar } from '../components/ui/controls';
import { Tooltip } from '../components/ui/tooltip';
import { api, useApi } from '../lib/api';

const BUCKET_LABEL = { retirement: 'Retirement', taxable: 'Taxable brokerage', crypto: 'Crypto' } as const;
const BUCKET_COLOR = { retirement: 'var(--cat-0)', taxable: 'var(--cat-5)', crypto: 'var(--cat-1)' } as const;

function quantityText(quantity: string): string {
  const [whole = '0', frac] = quantity.replace('-', '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `${quantity.startsWith('-') ? '−' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}

function priceText(price: string | null): string {
  if (price === null) return 'Unknown';
  const [whole = '0', frac = ''] = price.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `$${grouped}.${frac.padEnd(2, '0')}`;
}

function AccountHoldings({ account }: { account: InvestmentAccountDto }) {
  return (
    <Card>
      <CardHeader
        title={account.label}
        description={account.role === 'retirement' ? 'Retirement' : account.role === 'crypto' ? 'Crypto (never counted as cash or emergency reserve)' : account.role === 'education' ? 'Education savings' : 'Taxable brokerage'}
        actions={<FigureValue figure={account.balance} className="text-emph font-semibold" />}
      />
      <CardBody className="flex flex-col gap-4">
        {account.margin ? (
          <div className="rounded-md border border-border bg-raised p-4">
            <div className="flex items-center justify-between">
              <p className="text-body font-semibold text-fg">Margin</p>
              <span className="flex items-center gap-2 text-body text-fg-2">
                Rate <RateValue rate={account.margin.rate} />
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
              <StatRow label="Gross holdings" value={<Money cents={account.margin.grossHoldings} tone="plain" />} />
              <StatRow label="Negative cash (margin)" value={<Money cents={account.margin.negativeCash} />} />
              <StatRow label="Net equity" value={<Money cents={account.margin.netEquity} tone="plain" />} emphasis />
              <StatRow
                label="Account balance"
                value={account.margin.accountBalance === null ? <span className="text-fg-3">Unknown</span> : <Money cents={account.margin.accountBalance} tone="plain" />}
                hint={account.margin.difference === null ? undefined : account.margin.difference === 0 ? 'Reconciles to the cent' : undefined}
                emphasis
              />
            </dl>
            {account.margin.difference !== null && account.margin.difference !== 0 ? (
              <p className="mt-2 text-caption text-warning">
                Holdings and the reported balance differ by <Money cents={account.margin.difference} tone="plain" />. The reported balance is used for net worth.
              </p>
            ) : null}
          </div>
        ) : null}
        {account.holdings.length === 0 ? (
          <p className="text-body text-fg-2">No holdings reported for this account. Its balance still counts toward net worth.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] table-fixed text-body">
              <caption className="sr-only">Holdings in {account.label}</caption>
              <colgroup>
                <col className="w-[32%]" />
                <col className="w-[12%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr className="text-caption text-fg-3">
                  <th scope="col" className="py-2 text-left font-medium">Holding</th>
                  <th scope="col" className="py-2 text-right font-medium">Quantity</th>
                  <th scope="col" className="py-2 text-right font-medium">Price</th>
                  <th scope="col" className="py-2 text-right font-medium">Value</th>
                  <th scope="col" className="py-2 text-right font-medium">Cost basis</th>
                  <th scope="col" className="py-2 text-right font-medium">Unrealized</th>
                </tr>
              </thead>
              <tbody>
                {account.holdings.map((h) => (
                  <tr key={h.id} className="border-t border-border">
                    <td className="py-2 pr-4">
                      <span className="font-medium text-fg">{h.symbol ?? h.name}</span>
                      {h.symbol ? <span className="block truncate text-caption text-fg-3">{h.name}</span> : null}
                    </td>
                    <td className="py-2 text-right tabular">{h.securityType === 'cash' ? '—' : quantityText(h.quantity)}</td>
                    <td className="py-2 text-right tabular">
                      {h.securityType === 'cash' ? '—' : priceText(h.priceDollars)}
                      {h.priceAsOf && h.securityType !== 'cash' ? <span className="block text-caption text-fg-3">{formatShortDate(h.priceAsOf)}</span> : null}
                    </td>
                    <td className="py-2 text-right"><Money cents={h.value} /></td>
                    <td className="py-2 text-right">
                      {h.securityType === 'cash' ? <span className="text-fg-3">—</span> : h.costBasis === null ? (
                        <Tooltip content="The institution did not report a cost basis for this holding.">
                          <span tabIndex={0} className="text-fg-2">Unknown</span>
                        </Tooltip>
                      ) : (
                        <Money cents={h.costBasis} tone="plain" />
                      )}
                    </td>
                    <td className="py-2 text-right">{h.unrealized === null ? <span className="text-fg-3">—</span> : <Money cents={h.unrealized} signed tone="change" />}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-strong font-medium">
                  <td className="py-2" colSpan={3}>
                    Holdings total
                    {account.reconciles === true ? <Badge tone="positive" className="ml-2">Matches balance</Badge> : account.reconciles === false && !account.margin ? <Badge tone="warning" className="ml-2">Differs from balance</Badge> : null}
                  </td>
                  <td className="py-2 text-right"><Money cents={account.holdingsTotal} /></td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
            {account.reconciles === false && !account.margin && account.balance.cents !== null ? (
              <p className="mt-2 text-caption text-warning">
                Reported balance <Money cents={account.balance.cents} tone="plain" /> differs from the holdings total, usually because prices were captured at different times. Net worth uses the reported balance; holdings are never added on top.
              </p>
            ) : null}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export function InvestmentsPage() {
  const query = useApi(['investments'], api.investments);
  const data = query.data;
  const allocationTotal = data ? sumCents(data.allocation.map((a) => a.total.cents)) : cents(0);
  return (
    <>
      <PageHeader title="Investments" description="Holdings by account. Balances count once in net worth; holdings explain them." />
      {query.isPending ? (
        <PageSkeleton panels={3} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : data.accounts.length === 0 ? (
        <Card>
          <EmptyState icon={ChartNoAxesCombined} title="No investment accounts" body="Link a brokerage, retirement or crypto account, or add one manually." />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Allocation by account type" description={<span className="flex flex-wrap items-center gap-2">Total <Money cents={data.total.cents} tone="plain" className="text-fg" /> <TotalNote total={data.total} /></span>} />
            <CardBody className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {data.allocation.map((bucket) => {
                const share = allocationTotal > 0 ? (ratioBasisPoints(bucket.total.cents, allocationTotal) ?? 0) : 0;
                return (
                  <div key={bucket.bucket} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-body text-fg-2">
                        <span className="inline-block size-2 rounded-full" style={{ backgroundColor: BUCKET_COLOR[bucket.bucket] }} aria-hidden />
                        {BUCKET_LABEL[bucket.bucket]}
                      </span>
                      <span className="text-caption text-fg-3 tabular">{formatPercentFromBasisPoints(share)}</span>
                    </div>
                    <Money cents={bucket.total.cents} tone="plain" className="text-section font-semibold text-fg" />
                    <ProgressBar valueBps={share} color={BUCKET_COLOR[bucket.bucket]} label={`${BUCKET_LABEL[bucket.bucket]} share`} />
                    <TotalNote total={bucket.total} />
                  </div>
                );
              })}
            </CardBody>
          </Card>
          {data.accounts.map((account) => (
            <AccountHoldings key={account.accountId} account={account} />
          ))}
          <p className="flex items-center gap-2 text-caption text-fg-3">
            <Scale className="size-4" aria-hidden />
            No performance analytics by design. Unrealized gain/loss = value − cost basis when the basis is known.
          </p>
        </div>
      )}
    </>
  );
}
