import { daysBetween, minDate, type CalendarDate } from '../dates/calendar';
import { addCents, cents, negCents, type Cents } from '../money/cents';
import type { BasisPoints } from '../money/rates';
import type { Figure, Provenance, RateFigure, Total } from '../schemas/primitives';

export interface StalenessThresholds {
  linkedBalanceDays: number;
  manualBalanceDays: number;
  manualTermDays: number;
}

export const DEFAULT_STALENESS: StalenessThresholds = {
  // A rough monthly snapshot is the goal: a balance up to a month old still counts as current.
  linkedBalanceDays: 31,
  manualBalanceDays: 31,
  manualTermDays: 90,
};

/** How many days a value of this provenance may age before it is stale. Derived values never go stale on their own. */
export function thresholdFor(
  provenance: Provenance,
  kind: 'balance' | 'term',
  thresholds: StalenessThresholds,
): number | null {
  if (provenance.source === 'derived') return null;
  if (provenance.source === 'plaid') return kind === 'balance' ? thresholds.linkedBalanceDays : thresholds.manualTermDays;
  return kind === 'balance' ? thresholds.manualBalanceDays : thresholds.manualTermDays;
}

export function ageInDays(provenance: Provenance, today: CalendarDate): number {
  return Math.max(0, daysBetween(provenance.asOf, today));
}

export function knownFigure(amount: Cents, provenance: Provenance | null, explanation: string | null = null): Figure {
  return { status: 'known', cents: amount, explanation, provenance, staleDays: null };
}

export function unknownFigure(reason: string, provenance: Provenance | null = null): Figure {
  return { status: 'unknown', cents: null, explanation: reason, provenance, staleDays: null };
}

/** Build a figure from a stored value and its provenance, applying staleness. */
export function figureFrom(args: {
  amount: Cents | null;
  unknownReason?: string | null;
  provenance: Provenance | null;
  today: CalendarDate;
  kind: 'balance' | 'term';
  thresholds: StalenessThresholds;
  explanation?: string | null;
}): Figure {
  if (args.amount === null) {
    return unknownFigure(args.unknownReason ?? 'No value has been recorded yet.', args.provenance);
  }
  if (!args.provenance) return knownFigure(args.amount, null, args.explanation ?? null);
  const limit = thresholdFor(args.provenance, args.kind, args.thresholds);
  const age = ageInDays(args.provenance, args.today);
  if (limit !== null && age > limit) {
    return {
      status: 'stale',
      cents: args.amount,
      explanation: args.explanation ?? null,
      provenance: args.provenance,
      staleDays: age,
    };
  }
  return knownFigure(args.amount, args.provenance, args.explanation ?? null);
}

export function rateFigureFrom(args: {
  bps: BasisPoints | null;
  unknownReason?: string;
  provenance: Provenance | null;
  label?: string | null;
  today: CalendarDate;
  thresholds: StalenessThresholds;
}): RateFigure {
  if (args.bps === null) {
    return {
      status: 'unknown',
      bps: null,
      explanation: args.unknownReason ?? 'Rate not known.',
      provenance: args.provenance,
      staleDays: null,
      label: args.label ?? null,
      candidates: [],
    };
  }
  const limit = args.provenance ? thresholdFor(args.provenance, 'term', args.thresholds) : null;
  const age = args.provenance ? ageInDays(args.provenance, args.today) : 0;
  const stale = limit !== null && age > limit;
  return {
    status: stale ? 'stale' : 'known',
    bps: args.bps,
    explanation: args.provenance?.confidence === 'inferred' || args.provenance?.confidence === 'conditional' ? (args.unknownReason ?? null) : null,
    provenance: args.provenance,
    staleDays: stale ? age : null,
    label: args.label ?? null,
    candidates: [],
  };
}

export function negateFigure(figure: Figure): Figure {
  return figure.cents === null ? figure : { ...figure, cents: negCents(figure.cents) };
}

/**
 * Sum figures. Unknowns are excluded and counted, never treated as zero.
 * `labels` names each figure for the "excludes …" explanation.
 */
export function sumFigures(items: ReadonlyArray<{ figure: Figure; label: string }>): Total {
  let total = cents(0);
  let unknownCount = 0;
  let staleCount = 0;
  let inferredCount = 0;
  const unknownLabels: string[] = [];
  for (const { figure, label } of items) {
    if (figure.status === 'unknown' || figure.cents === null) {
      unknownCount += 1;
      unknownLabels.push(label);
      continue;
    }
    total = addCents(total, figure.cents);
    if (figure.status === 'stale') staleCount += 1;
    if (figure.provenance?.confidence === 'inferred' || figure.provenance?.confidence === 'conditional') inferredCount += 1;
  }
  return { cents: total, unknownCount, staleCount, inferredCount, unknownLabels };
}

const CONFIDENCE_ORDER = ['verified', 'user_confirmed', 'conditional', 'inferred'] as const;

/**
 * A derived figure built from components: stale if any component is stale, unknown if any is
 * unknown, as certain as its weakest component and as old as its oldest.
 */
export function derivedFigure(
  amount: Cents | null,
  components: readonly Figure[],
  today: CalendarDate,
  explanation: string,
  unknownReason = 'Depends on a value that is unknown.',
): Figure {
  const inputs = components.flatMap((c) => (c.provenance ? [c.provenance] : []));
  const provenance: Provenance = {
    source: 'derived',
    asOf: inputs.map((p) => p.asOf).reduce(minDate, today),
    retrievedAt: new Date().toISOString(),
    confidence: [...CONFIDENCE_ORDER].reverse().find((level) => inputs.some((p) => p.confidence === level)) ?? 'verified',
    evidenceNote: null,
  };
  if (amount === null || components.some((c) => c.status === 'unknown')) {
    return unknownFigure(unknownReason, provenance);
  }
  const staleDays = components.reduce<number | null>(
    (max, c) => (c.status === 'stale' && c.staleDays !== null ? Math.max(max ?? 0, c.staleDays) : max),
    null,
  );
  return {
    status: staleDays !== null ? 'stale' : 'known',
    cents: amount,
    explanation,
    provenance,
    staleDays,
  };
}

export function provenanceLabel(provenance: Provenance | null): string {
  if (!provenance) return 'unknown';
  if (provenance.confidence === 'inferred') return 'inferred';
  switch (provenance.source) {
    case 'plaid':
      return 'linked';
    case 'manual':
      return 'manual';
    case 'import':
      return 'imported';
    case 'derived':
      return 'derived';
  }
}
