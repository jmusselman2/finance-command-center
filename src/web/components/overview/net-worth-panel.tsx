/** Assets less debts, then everything that could not be counted. */
import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CalendarDate } from '@shared/dates/calendar';
import { changePeriodText, comparedNoteText, recordedNoteText } from '../../lib/balanceDates';
import { isTotalKnown } from '@shared/domain/certainty';
import { absCents, formatMoney, negCents } from '@shared/money/cents';
import type { Overview } from '@shared/schemas/api';
import { cn } from '../../lib/cn';
import { TotalNote, TotalValue, UnknownValue } from '../money';
import { Card, CardBody, CardHeader } from '../ui/card';
import { Tooltip } from '../ui/tooltip';

const MAX_UNKNOWN = 4;

function ChangeNote({ data, today, debt = false }: { data: Overview['netWorth'] | Overview['debt']; today: CalendarDate; debt?: boolean }) {
  const { change, recorded } = data;
  const dates = recordedNoteText(recorded, today);
  const period = changePeriodText(change, today, debt ? 'this month' : 'in 30 days');
  const comparison = comparedNoteText(change);
  const amount = change.amount;
  const text = amount === null || change.to === null
    ? debt ? 'No balances recorded this month' : 'No balances to compare over 30 days'
    : amount === 0 ? `Unchanged ${period}` : `${amount > 0 ? 'Up' : 'Down'} ${formatMoney(absCents(amount))} ${period}`;
  return (
    <>
      {isTotalKnown(data.total) ? text : null}
      {comparison && amount !== null ? <span className="block">{comparison}</span> : null}
      {dates ? <span className="block">{dates}</span> : null}
      <TotalNote total={data.total} className="block" />
    </>
  );
}

function Row({ label, note, className, children }: { label: string; note?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 py-2', className)}>
      <dt className="min-w-0">
        {label}
        {note ? <span className="block text-caption font-normal text-fg-2">{note}</span> : null}
      </dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

export function NetWorthPanel({ netWorth, debt, today }: { today: CalendarDate; netWorth: Overview['netWorth']; debt: Overview['debt'] }) {
  const { assets, liabilities, total } = netWorth;
  const unknown = total.unknownLabels;
  const more = unknown.length - MAX_UNKNOWN;
  return (
    <Card>
      <CardHeader
        title="Net worth"
        actions={
          <Tooltip
            wide
            side="bottom"
            content={`Unknown balances are left out, never counted as $0. Margin (${formatMoney(debt.marginExcluded)}) is already subtracted inside brokerage balances, so it is not listed as a debt. Non-mortgage debt covers cards, loans and lines of credit. See Debt for the gross view.`}
          >
            <button type="button" className="p-1 text-fg-2 transition-ui hover:text-fg" aria-label="How net worth is calculated">
              <Info className="size-4" aria-hidden />
            </button>
          </Tooltip>
        }
      />
      <CardBody className="pt-2">
        <dl className="text-body">
          <Row label="Assets" note={<TotalNote total={assets} />}>
            <TotalValue total={assets} />
          </Row>
          <Row label="Debts" note={<TotalNote total={liabilities} />}>
            <TotalValue total={{ ...liabilities, cents: negCents(liabilities.cents) }} />
          </Row>
          <Row
            label="Tracked so far"
            className="text-section"
            note={<ChangeNote data={netWorth} today={today} />}
          >
            <TotalValue total={total} />
          </Row>
          <Row label="Debt (non-mortgage)" note={<ChangeNote data={debt} today={today} debt />}>
            <TotalValue total={debt.total} />
          </Row>
          {unknown.slice(0, MAX_UNKNOWN).map((label) => (
            <Row key={label} label={label}>
              <UnknownValue reason="Not counted in the total." />
            </Row>
          ))}
        </dl>
        {more > 0 ? <p className="text-caption text-fg-2">and {more} more</p> : null}
      </CardBody>
    </Card>
  );
}
