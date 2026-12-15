/**
 * The only way money reaches the screen. Unknown figures render "Unknown" with a reason —
 * never $0.00. Stale and manual figures carry the provenance badge; inferred figures get a
 * dotted underline with their explanation.
 */
import { AlertTriangle, CircleHelp } from 'lucide-react';
import { createContext, useContext, type ComponentProps } from 'react';
import { formatShortDate, type CalendarDate } from '@shared/dates/calendar';
import { formatMoney, type Cents } from '@shared/money/cents';
import { formatRate } from '@shared/money/rates';
import type { Figure, RangeCoverageDto, RateFigure, Total } from '@shared/schemas/primitives';
import { cn } from '../lib/cn';
import { Tooltip } from './ui/tooltip';

/** Today's date, for badges that say when a balance is from. Null (no badge) when unknown. */
export const TodayContext = createContext<CalendarDate | null>(null);

export function Money({ cents, signed, tone = 'auto', compact, className }: { cents: Cents; signed?: boolean; tone?: 'auto' | 'plain' | 'change'; compact?: boolean; className?: string }) {
  const negative = cents < 0;
  const toneClass = tone === 'plain' ? '' : tone === 'change' ? (cents > 0 ? 'text-positive' : negative ? 'text-negative' : '') : negative ? 'text-negative' : '';
  return (
    <span className={cn('tabular whitespace-nowrap', toneClass, className)}>
      {formatMoney(cents, { ...(signed ? { signed } : {}), ...(compact ? { compact } : {}) })}
    </span>
  );
}

function provenanceDetail(figure: Figure): string | null {
  const p = figure.provenance;
  if (!p) return null;
  const source = p.source === 'plaid' ? 'Linked' : p.source === 'manual' ? 'Manual' : p.source === 'import' ? 'Imported' : 'Derived';
  const confidence = { verified: 'verified', user_confirmed: 'confirmed by you', conditional: 'conditional', inferred: 'inferred' }[p.confidence];
  return `${source}, ${confidence}, as of ${formatShortDate(p.asOf)}${p.evidenceNote ? `. Evidence: ${p.evidenceNote}` : ''}`;
}

export function ProvenanceBadge({ figure, className }: { figure: Figure; className?: string }) {
  const today = useContext(TodayContext);
  if (figure.status === 'unknown') return null;
  if (figure.status === 'stale') {
    return (
      <Tooltip content={`Older than the staleness threshold. ${provenanceDetail(figure) ?? ''}`}>
        <span tabIndex={0} className={cn('inline-flex h-5 items-center gap-1 rounded-sm bg-warning-soft px-2 text-caption font-medium whitespace-nowrap text-warning', className)}>
          <AlertTriangle className="size-3" aria-hidden />
          Stale · {figure.staleDays ?? 0} days
        </span>
      </Tooltip>
    );
  }
  if (figure.provenance?.source === 'manual') {
    return (
      <Tooltip content={provenanceDetail(figure)}>
        <span tabIndex={0} className={cn('inline-flex h-5 items-center rounded-sm bg-hover px-2 text-caption font-medium whitespace-nowrap text-fg-2', className)}>
          Manual · as of {formatShortDate(figure.provenance.asOf)}
        </span>
      </Tooltip>
    );
  }
  // A balance counts as current for up to a month, so one that isn't from today says when it is from.
  const source = figure.provenance?.source === 'plaid' ? 'Linked' : figure.provenance?.source === 'import' ? 'Imported' : null;
  if (figure.provenance && source && today !== null && figure.provenance.asOf < today) {
    return (
      <Tooltip content={provenanceDetail(figure)}>
        <span tabIndex={0} className={cn('inline-flex h-5 items-center rounded-sm bg-hover px-2 text-caption font-medium whitespace-nowrap text-fg-2', className)}>
          {source} · as of {formatShortDate(figure.provenance.asOf)}
        </span>
      </Tooltip>
    );
  }
  return null;
}

export function UnknownValue({ reason, className }: { reason: string | null; className?: string }) {
  return (
    <Tooltip content={reason ?? 'Not known yet.'}>
      <span tabIndex={0} className={cn('inline-flex items-center gap-1 whitespace-nowrap text-fg-2', className)}>
        Unknown
        <CircleHelp className="size-4 text-fg-3" aria-hidden />
        <span className="sr-only">: {reason ?? 'Not known yet.'}</span>
      </span>
    </Tooltip>
  );
}

/** An amount that may not be known. Never falls back to $0.00. */
export function KnownMoney({ cents, reason, ...money }: { cents: Cents | null; reason: string | null } & Omit<ComponentProps<typeof Money>, 'cents'>) {
  return cents === null ? <UnknownValue reason={reason} {...(money.className ? { className: money.className } : {})} /> : <Money cents={cents} {...money} />;
}

/** States how far the transactions reach when a period isn't fully covered. */
export function CoverageNote({ coverage, className }: { coverage: RangeCoverageDto; className?: string }) {
  if (coverage.note === null) return null;
  return <p className={cn('text-caption text-fg-2', className)}>{coverage.note}</p>;
}

/** A figure with its provenance. `badge="inline"` puts the badge next to the amount; "below" stacks it. */
export function FigureValue({ figure, className, badge = 'inline', signed, tone = 'auto' }: { figure: Figure; className?: string; badge?: 'inline' | 'below' | 'none'; signed?: boolean; tone?: 'auto' | 'plain' }) {
  if (figure.status === 'unknown' || figure.cents === null) return <UnknownValue reason={figure.explanation} className={className} />;
  const inferred = figure.provenance?.confidence === 'inferred';
  const amount = <Money cents={figure.cents} tone={tone} {...(signed ? { signed } : {})} className={cn(inferred && 'underline-inferred')} />;
  const value = inferred ? (
    <Tooltip content={<span><span className="font-medium">Inferred.</span> {figure.explanation ?? 'Estimated from related data.'}</span>} wide>
      <span tabIndex={0} className="cursor-help">
        {amount}
      </span>
    </Tooltip>
  ) : (
    amount
  );
  if (badge === 'none') return <span className={className}>{value}</span>;
  return (
    <span className={cn('inline-flex gap-2', badge === 'below' ? 'flex-col items-end' : 'flex-wrap items-center justify-end', className)}>
      {value}
      <ProvenanceBadge figure={figure} />
    </span>
  );
}

export function RateValue({ rate, className }: { rate: RateFigure; className?: string }) {
  if (rate.status === 'conflict') {
    return (
      <Tooltip content={rate.explanation} wide>
        <span tabIndex={0} className={cn('inline-flex h-6 items-center gap-1 rounded-sm bg-warning-soft px-2 text-caption font-medium text-warning', className)}>
          <AlertTriangle className="size-3" aria-hidden />
          Conflict
        </span>
      </Tooltip>
    );
  }
  if (rate.status === 'unknown' || rate.bps === null) return <UnknownValue reason={rate.explanation} className={className} />;
  const unverified = rate.provenance?.confidence === 'conditional' || rate.provenance?.confidence === 'inferred';
  const text = <span className={cn('tabular', unverified && 'underline-inferred')}>{formatRate(rate.bps)}</span>;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {unverified ? (
        <Tooltip content={`Unverified. ${rate.explanation ?? ''}`}>
          <span tabIndex={0} className="cursor-help">
            {text}
          </span>
        </Tooltip>
      ) : (
        text
      )}
      {rate.status === 'stale' ? <span className="text-caption text-warning">Stale · {rate.staleDays ?? 0} days</span> : null}
    </span>
  );
}

/** "excludes 3 unknowns · includes 1 stale" */
export function TotalNote({ total, className }: { total: Total; className?: string }) {
  const parts: string[] = [];
  if (total.unknownCount > 0) parts.push(`excludes ${total.unknownCount} unknown${total.unknownCount === 1 ? '' : 's'}`);
  if (total.staleCount > 0) parts.push(`includes ${total.staleCount} stale`);
  if (total.inferredCount > 0) parts.push(`includes ${total.inferredCount} inferred`);
  if (parts.length === 0) return null;
  const note = <span className={cn('text-caption text-fg-3', className)}>{parts.join(' · ')}</span>;
  if (total.unknownLabels.length === 0) return note;
  return (
    <Tooltip content={<span>Not included: {total.unknownLabels.join(', ')}.</span>} wide>
      <span tabIndex={0} className="cursor-help">
        {note}
      </span>
    </Tooltip>
  );
}
