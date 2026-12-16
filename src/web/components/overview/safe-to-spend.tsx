/**
 * The first thing on Overview: cash drawn to scale, split into what is free (water) and what is
 * held back (sand). The two colors are equally bright, so they always have a gap between them.
 */
import { Info } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { formatWeekdayDate } from '@shared/dates/calendar';
import type { Certainty } from '@shared/domain/certainty';
import { safeToSpendPlan, type HeldLine, type HeldList } from '@shared/domain/safeToSpendPlan';
import { formatMoney, type Cents } from '@shared/money/cents';
import type { SafeToSpend } from '@shared/schemas/api';
import { cn } from '../../lib/cn';
import { CertainMoney, Money } from '../money';
import { Tooltip } from '../ui/tooltip';

/** Side by side only fits from 1280px up. The shares are named apart from the --held color token. */
const COLUMNS = 'grid-cols-[var(--share-safe)_var(--share-held)]';
const SIDE_BY_SIDE = 'xl:min-h-[216px] xl:grid-cols-[var(--share-safe)_var(--share-held)]';

function HeroAmount({ amount, certainty, explanation }: { amount: Cents; certainty: Certainty; explanation: string | null }) {
  return (
    <p className="hero-lines mt-1 text-hero">
      <CertainMoney cents={amount} certainty={certainty} detail={explanation} />
    </p>
  );
}

function Region({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex flex-col p-4', className)}>{children}</div>;
}

function HeldRow({ line }: { line: HeldLine }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0">{line.label}</span>
      <span className="whitespace-nowrap">
        {line.estimated ? <CertainMoney cents={line.amount} certainty="inferred" detail={line.detail ?? 'Includes an estimated amount.'} /> : <Money cents={line.amount} />}
      </span>
    </li>
  );
}

/** When each bill is due, and where each reserve comes from. */
function HeldBackDetails({ lines }: { lines: readonly HeldLine[] }) {
  if (lines.length === 0) return null;
  return (
    <Tooltip
      wide
      side="bottom"
      content={
        <ul className="flex flex-col gap-1">
          {lines.map((line) => (
            <li key={`${line.label}-${line.detail ?? ''}`}>
              <span className="font-medium">
                {line.label}, {line.estimated ? '~' : ''}
                {formatMoney(line.amount)}
              </span>
              {line.detail ? <span className="block text-fg-2">{line.detail}</span> : null}
            </li>
          ))}
        </ul>
      }
    >
      <button type="button" className="p-1" aria-label="Why each amount is held back">
        <Info className="size-4" aria-hidden />
      </button>
    </Tooltip>
  );
}

function HeldBack({ held, total }: { held: HeldList; total: { amount: Cents; certainty: Certainty; doubt: string | null } | null }) {
  return (
    <Region className="justify-between gap-4 bg-held text-held-fg">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body">Held back</h3>
          <HeldBackDetails lines={held.all} />
        </div>
        {total === null ? null : (
          <p className="text-section">
            <CertainMoney cents={total.amount} certainty={total.certainty} detail={`The sum of the bills and reserves below. ${total.doubt ?? ''}`} />
          </p>
        )}
      </div>
      <ul className="flex max-w-[480px] flex-col gap-1 text-body">
        {held.lines.map((line) => (
          <HeldRow key={`${line.label}-${line.detail ?? ''}-${line.amount}`} line={line} />
        ))}
        {held.moreCount > 0 ? <HeldRow line={{ label: `and ${held.moreCount} more`, detail: null, amount: held.moreTotal, estimated: held.moreEstimated }} /> : null}
      </ul>
    </Region>
  );
}

/** The same split as a thin bar, for layouts where the regions themselves are not to scale. */
function ScaleBar({ className }: { className?: string }) {
  return (
    <div className={cn('grid h-6 gap-1', COLUMNS, className)} aria-hidden>
      <div className="bg-water" />
      <div className="bg-held" />
    </div>
  );
}

function CashSplit({ data }: { data: SafeToSpend }) {
  const plan = safeToSpendPlan(data);
  const heading = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h2 className="text-section">{plan.heading}</h2>
      {data.nextPayday && data.daysUntilPayday !== null ? (
        <span className="text-caption">{formatWeekdayDate(data.nextPayday)} · {data.daysUntilPayday} day{data.daysUntilPayday === 1 ? '' : 's'}</span>
      ) : data.nextPayday === null ? (
        <span className="text-caption">Payday not detected yet</span>
      ) : null}
    </div>
  );

  const hasEstimates = plan.kind !== 'open' && plan.held.all.some((line) => line.estimated);
  const heldQuality = hasEstimates
    ? { certainty: 'inferred' as const, doubt: 'Includes estimated bills.' }
    : { certainty: 'worked_out' as const, doubt: null };

  switch (plan.kind) {
    case 'unknown':
      return (
        <section className="grid gap-1">
          <div className="hatch-unknown p-4">
            <div className="inline-block max-w-full bg-bg p-4">
              {heading}
              <p className="mt-2 text-kpi">Unknown</p>
              <p className="mt-2 text-body">{plan.reason}</p>
            </div>
          </div>
          {plan.held.lines.length > 0 ? <HeldBack held={plan.held} total={null} /> : null}
        </section>
      );

    case 'short':
      return (
        <section className="grid gap-1">
          <Region className="bg-held text-held-fg">
            {heading}
            <HeroAmount amount={plan.amount} certainty={plan.certainty} explanation={data.figure.explanation} />
            <p className="mt-4">
              {plan.note} {plan.doubt}
            </p>
          </Region>
          {plan.held.lines.length > 0 ? <HeldBack held={plan.held} total={{ amount: plan.heldTotal, ...heldQuality }} /> : null}
        </section>
      );

    case 'open':
      return (
        <section>
          <Region className="bg-water text-fg">
            {heading}
            <HeroAmount amount={plan.amount} certainty={plan.certainty} explanation={data.figure.explanation} />
            <p className="mt-4">
              {plan.source} Nothing is held back. {plan.doubt}
            </p>
          </Region>
        </section>
      );

    case 'split': {
      const shares = { '--share-safe': `${plan.safeShareBps}fr`, '--share-held': `${10000 - plan.safeShareBps}fr` } as CSSProperties;
      return (
        <section className="grid gap-1" style={shares}>
          <ScaleBar className={cn(plan.sideBySide && 'xl:hidden')} />
          <div className={cn('grid gap-1', plan.sideBySide && SIDE_BY_SIDE)}>
            <Region className="bg-water text-fg">
              {heading}
              <HeroAmount amount={plan.amount} certainty={plan.certainty} explanation={data.figure.explanation} />
              <p className="mt-auto max-w-[80ch] pt-4">
                {plan.source} {plan.doubt} {plan.sideBySide ? <span className="hidden xl:inline">This whole block is that cash, drawn to scale.</span> : null}
              </p>
            </Region>
            <HeldBack held={plan.held} total={{ amount: plan.heldTotal, ...heldQuality }} />
          </div>
        </section>
      );
    }
  }
}

export function SafeToSpendPanel({ data }: { data: SafeToSpend }) {
  const reserve = data.reserve;
  const accounts = data.lines.filter((line) => line.kind === 'cash');
  return (
    <section aria-label="Safe to spend" className="flex flex-col gap-2">
      <CashSplit data={data} />
      {data.caveat ? <p className="text-body">{data.caveat}</p> : null}
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-caption text-fg-2">
        {reserve ? (
          <p>
            Emergency reserve: {reserve.target === null || reserve.held === null ? 'unknown' : `${formatMoney(reserve.held)} of ${formatMoney(reserve.target)}`}
            {reserve.gap !== null && reserve.gap > 0 ? ` · ${formatMoney(reserve.gap)} short of target` : null}. Shown for reference, not subtracted.
          </p>
        ) : null}
        {accounts.length > 0 ? (
          <details>
            <summary className="cursor-pointer font-medium text-accent">Cash by account</summary>
            <ul className="mt-2">
              {accounts.map((line, index) => <li key={index}>{line.label} · {formatMoney(line.amount)} {line.detail}</li>)}
            </ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}
