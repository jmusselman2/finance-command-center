/**
 * The only way money reaches the screen. Unknown figures render "Unknown" with a reason —
 * never $0.00. Balances, rates and totals carry a line that says how well they are known
 * (see certainty.tsx). Plain `Money` is for transaction amounts, changes and projections.
 */
import { AlertTriangle } from 'lucide-react';
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { formatShortDate, type CalendarDate } from '@shared/dates/calendar';
import { certaintyCaption, certaintyOf, certaintyOfRate, certaintyOfTotal, isTotalKnown, totalDetail, type Certainty } from '@shared/domain/certainty';
import { formatMoney, type Cents } from '@shared/money/cents';
import { formatRate } from '@shared/money/rates';
import type { Figure, Provenance, RangeCoverageDto, RateFigure, Total } from '@shared/schemas/primitives';
import { cn } from '../lib/cn';
import { CertaintyMark } from './certainty';
import { Tooltip } from './ui/tooltip';

/** An amount that may not be known. Never falls back to $0.00. */
export function KnownMoney({ cents, reason, ...money }: { cents: Cents | null; reason: string | null } & Omit<ComponentProps<typeof Money>, 'cents'>) {
  return cents === null ? <UnknownValue reason={reason} {...(money.className ? { className: money.className } : {})} /> : <Money cents={cents} {...money} />;
}

/** States how far the transactions reach when a period isn't fully covered. */
export function CoverageNote({ coverage, className }: { coverage: RangeCoverageDto; className?: string }) {
  if (coverage.note === null) return null;
  return <p className={cn('text-caption text-fg-2', className)}>{coverage.note}</p>;
}

export const TodayContext = createContext<CalendarDate | null>(null);

export function Money({ cents, signed, compact, className }: { cents: Cents; signed?: boolean; compact?: boolean; className?: string }) {
  return (
    <span className={cn('tabular whitespace-nowrap', className)}>
      {formatMoney(cents, { ...(signed ? { signed } : {}), ...(compact ? { compact } : {}) })}
    </span>
  );
}

function sourceDetail(provenance: Provenance): string {
  const source = { plaid: 'Linked', manual: 'Entered by you', import: 'Imported', derived: 'Worked out' }[provenance.source];
  const confidence = { verified: 'verified', user_confirmed: 'confirmed by you', conditional: 'conditional', inferred: 'inferred' }[provenance.confidence];
  return `${source}, ${confidence}, as of ${formatShortDate(provenance.asOf)}.${provenance.evidenceNote ? ` Evidence: ${provenance.evidenceNote}.` : ''}`;
}

/** What the tooltip adds to the line's own label. */
export function certaintyDetail(certainty: Certainty, explanation: string | null, provenance: Provenance | null): string | null {
  switch (certainty) {
    case 'stale':
      // A derived value is dated today. What is old is a balance behind it, so don't quote its own date.
      if (provenance?.source === 'derived') return ['Built from a balance older than the staleness threshold.', explanation].filter(Boolean).join(' ');
      return ['Older than the staleness threshold.', provenance ? sourceDetail(provenance) : null, explanation].filter(Boolean).join(' ');
    case 'inferred':
      return [provenance?.confidence === 'conditional' ? 'Conditional, unverified.' : null, explanation ?? 'Estimated from related data.', provenance && provenance.source !== 'derived' ? sourceDetail(provenance) : null].filter(Boolean).join(' ');
    case 'entered':
      if (!provenance) return explanation;
      return `As of ${formatShortDate(provenance.asOf)}.${provenance.evidenceNote ? ` Evidence: ${provenance.evidenceNote}.` : ''}`;
    case 'worked_out':
      return explanation;
    case 'linked':
      return provenance?.source === 'import' ? sourceDetail(provenance) : null;
    case 'unknown':
    case 'conflict':
      return explanation;
  }
}

export function UnknownValue({ reason, className }: { reason: string | null; className?: string }) {
  return (
    <Tooltip content={reason ?? 'Not known yet.'}>
      <span tabIndex={0} className={cn('relative inline-flex cursor-help items-baseline gap-1 whitespace-nowrap text-fg', className)}>
        <span className="hatch-unknown h-4 w-3 self-center" aria-hidden />
        Unknown
        <span className="hatch-unknown h-4 w-3 self-center" aria-hidden />
        <span className="sr-only">: {reason ?? 'Not known yet.'}</span>
      </span>
    </Tooltip>
  );
}

/** An amount that arrives as plain cents but is shown as a balance, total or headline. */
export function CertainMoney({ cents, certainty, detail, className }: { cents: Cents; certainty: Certainty; detail?: ReactNode; className?: string }) {
  return (
    <span className={className}>
      <CertaintyMark certainty={certainty} detail={detail}>
        <Money cents={cents} />
      </CertaintyMark>
    </span>
  );
}

/**
 * A sum with its line. Zero with unknown parts is shown as unknown: the total can't say whether
 * anything in it was known, and $0.00 would claim that it was.
 */
export function TotalValue({ total, className }: { total: Total; className?: string }) {
  if (!isTotalKnown(total)) return <UnknownValue reason="No known balances to add up." className={className} />;
  return <CertainMoney cents={total.cents} certainty={certaintyOfTotal(total)} detail={totalDetail(total)} className={className} />;
}

function Captioned({ caption, placement, className, children }: { caption: string | null; placement: 'inline' | 'below' | 'none'; className?: string; children: ReactNode }) {
  if (placement === 'none' || caption === null) return <span className={className}>{children}</span>;
  return (
    // The amount comes first when read aloud, and stays at the right edge so columns line up.
    <span className={cn('inline-flex', placement === 'below' ? 'flex-col items-end gap-1' : 'flex-row-reverse flex-wrap items-baseline gap-x-3', className)}>
      {children}
      <span className="text-caption font-normal text-fg-2">{caption}</span>
    </span>
  );
}

/** A figure with its line and words. `badge="inline"` puts the words beside the amount; "below" stacks them. */
export function FigureValue({ figure, className, badge = 'inline', signed }: { figure: Figure; className?: string; badge?: 'inline' | 'below' | 'none'; signed?: boolean }) {
  const today = useContext(TodayContext);
  if (figure.status === 'unknown' || figure.cents === null) return <UnknownValue reason={figure.explanation} className={className} />;
  const certainty = certaintyOf(figure);
  const caption = certaintyCaption(figure, today);
  return (
    <Captioned caption={caption} placement={badge} className={className}>
      <CertaintyMark certainty={certainty} detail={certaintyDetail(certainty, figure.explanation, figure.provenance)} captioned={badge !== 'none' && caption !== null}>
        <Money cents={figure.cents} {...(signed ? { signed } : {})} />
      </CertaintyMark>
    </Captioned>
  );
}

export function RateValue({ rate, className }: { rate: RateFigure; className?: string }) {
  const today = useContext(TodayContext);
  if (rate.status === 'conflict') {
    return (
      <Tooltip content={rate.explanation} wide>
        <span tabIndex={0} className={cn('inline-flex cursor-help items-baseline gap-1 font-medium text-flag', className)}>
          <AlertTriangle className="size-4 self-center" aria-hidden />
          Conflict
        </span>
      </Tooltip>
    );
  }
  if (rate.status === 'unknown' || rate.bps === null) return <UnknownValue reason={rate.explanation} className={className} />;
  const certainty = certaintyOfRate(rate);
  const caption = certaintyCaption(rate, today);
  return (
    <Captioned caption={caption} placement="inline" className={className}>
      <CertaintyMark certainty={certainty} detail={certaintyDetail(certainty, rate.explanation, rate.provenance)} captioned={caption !== null}>
        <span className="tabular">{formatRate(rate.bps)}</span>
      </CertaintyMark>
    </Captioned>
  );
}

/** "excludes 3 unknowns, includes 1 stale" */
export function TotalNote({ total, className }: { total: Total; className?: string }) {
  const parts: string[] = [];
  if (total.unknownCount > 0) parts.push(`excludes ${total.unknownCount} unknown${total.unknownCount === 1 ? '' : 's'}`);
  if (total.staleCount > 0) parts.push(`includes ${total.staleCount} stale`);
  if (total.inferredCount > 0) parts.push(`includes ${total.inferredCount} inferred`);
  if (parts.length === 0) return null;
  const note = <span className={cn('text-caption text-fg-2', className)}>{parts.join(', ')}</span>;
  if (total.unknownLabels.length === 0) return note;
  return (
    <Tooltip content={<span>Not included: {total.unknownLabels.join(', ')}.</span>} wide>
      <span tabIndex={0} className="cursor-help">
        {note}
      </span>
    </Tooltip>
  );
}
