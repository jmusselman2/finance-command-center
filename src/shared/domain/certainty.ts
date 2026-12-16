/**
 * How well a figure is known. The interface draws this as the line under the figure, so a value
 * must always get its weakest quality: it may never look more certain than its data.
 */
import { formatShortDate } from '../dates/calendar';
import type { Figure, Provenance, RateFigure, Total } from '../schemas/primitives';

export type Certainty = 'unknown' | 'conflict' | 'stale' | 'inferred' | 'entered' | 'worked_out' | 'linked';

export const CERTAINTY_LABEL: Record<Certainty, string> = {
  unknown: 'Unknown',
  conflict: 'Conflict',
  stale: 'Stale',
  inferred: 'Inferred',
  entered: 'Entered by you',
  worked_out: 'Worked out',
  linked: 'Linked',
};

/** A missing source counts as entered. Calling it linked would claim a bank reported it. */
function certaintyOfProvenance(provenance: Provenance | null): Certainty {
  if (provenance === null) return 'entered';
  if (provenance.confidence === 'inferred' || provenance.confidence === 'conditional') return 'inferred';
  switch (provenance.source) {
    case 'manual':
      return 'entered';
    case 'derived':
      return 'worked_out';
    case 'plaid':
    case 'import':
      return 'linked';
  }
}

export function certaintyOf(figure: Figure): Certainty {
  if (figure.status === 'unknown') return 'unknown';
  if (figure.status === 'stale') return 'stale';
  return certaintyOfProvenance(figure.provenance);
}

export function certaintyOfRate(rate: RateFigure): Certainty {
  if (rate.status === 'unknown') return 'unknown';
  if (rate.status === 'conflict') return 'conflict';
  if (rate.status === 'stale') return 'stale';
  return certaintyOfProvenance(rate.provenance);
}

/** Unknowns are excluded from the sum, so they don't weaken it. */
export function certaintyOfTotal(total: Total): Certainty {
  if (total.staleCount > 0) return 'stale';
  if (total.inferredCount > 0) return 'inferred';
  return 'worked_out';
}

function countOf(count: number, kind: string): string {
  return `${count} ${kind} balance${count === 1 ? '' : 's'}`;
}

/** False for a sum of nothing but unknowns. It arrives as zero, but says nothing about the money. */
export function isTotalKnown(total: Total): boolean {
  return total.cents !== 0 || total.unknownCount === 0;
}

/** What a total is made of, in words, for its tooltip. */
export function totalDetail(total: Total): string {
  const weak = [total.staleCount > 0 ? countOf(total.staleCount, 'stale') : null, total.inferredCount > 0 ? countOf(total.inferredCount, 'inferred') : null].filter((part) => part !== null);
  const made = weak.length > 0 ? `The sum includes ${weak.join(' and ')}.` : total.unknownCount > 0 ? 'The sum of the known balances.' : 'The sum of every balance.';
  return total.unknownCount > 0 ? `${made} ${countOf(total.unknownCount, 'unknown')} ${total.unknownCount === 1 ? 'is' : 'are'} left out.` : made;
}

/** An amount computed from figures. An unknown input means something was assumed, so it counts as inferred. */
export function certaintyFromInputs(...figures: readonly Figure[]): Certainty {
  const inputs = figures.map(certaintyOf);
  if (inputs.includes('stale')) return 'stale';
  if (inputs.includes('inferred') || inputs.includes('unknown')) return 'inferred';
  return 'worked_out';
}

/** Words that stay visible beside a figure. The other lines explain themselves in a tooltip. */
export function certaintyCaption(figure: Figure | RateFigure, today: string | null = null): string | null {
  if (figure.status === 'unknown' || figure.status === 'conflict') return null;
  if (figure.status === 'stale') {
    const days = figure.staleDays ?? 0;
    return `Stale, ${days} day${days === 1 ? '' : 's'} old`;
  }
  const source = figure.provenance;
  if (source && today && source.asOf < today && certaintyOfProvenance(source) !== 'entered') {
    const label = certaintyOfProvenance(source) === 'inferred' ? 'Inferred' : source.source === 'import' ? 'Imported' : source.source === 'plaid' ? 'Linked' : 'Worked out';
    return `${label} · as of ${formatShortDate(source.asOf)}`;
  }
  if (certaintyOfProvenance(source) !== 'entered') return null;
  return figure.provenance ? `Entered by you, ${formatShortDate(figure.provenance.asOf)}` : 'Entered by you';
}
