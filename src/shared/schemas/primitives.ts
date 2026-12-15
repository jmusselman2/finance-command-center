import { z } from 'zod';
import { isCalendarDate, isMonthKey } from '../dates/calendar';
import { cents, type Cents } from '../money/cents';
import { basisPoints, type BasisPoints } from '../money/rates';

/** Integer cents on the wire → branded Cents. */
export const zCents = z
  .number()
  .int()
  .refine((v) => Number.isSafeInteger(v), 'Must be a safe integer')
  .transform((v): Cents => cents(v));

export const zBasisPoints = z
  .number()
  .int()
  .min(0)
  .max(100_000)
  .transform((v): BasisPoints => basisPoints(v));

export const zCalendarDate = z.string().refine(isCalendarDate, 'Use YYYY-MM-DD');

export const zMonthKey = z.string().refine(isMonthKey, 'Use YYYY-MM');

export const zSource = z.enum(['plaid', 'manual', 'import', 'derived']);
export type Source = z.infer<typeof zSource>;

export const zConfidence = z.enum(['verified', 'user_confirmed', 'conditional', 'inferred']);
export type Confidence = z.infer<typeof zConfidence>;

export const zAccountType = z.enum(['depository', 'credit', 'loan', 'investment', 'other']);
export type AccountType = z.infer<typeof zAccountType>;

export const zAccountRole = z.enum([
  'checking',
  'savings',
  'emergency',
  'cash_other',
  'credit_card',
  'line_of_credit',
  'installment_loan',
  'brokerage',
  'retirement',
  'crypto',
  'education',
  'asset',
  'liability_other',
]);
export type AccountRole = z.infer<typeof zAccountRole>;

export const zSide = z.enum(['asset', 'liability']);
export type Side = z.infer<typeof zSide>;

export const zTreatment = z.enum(['expense', 'income', 'transfer']);
export type Treatment = z.infer<typeof zTreatment>;

export const zProvenance = z.object({
  source: zSource,
  asOf: zCalendarDate,
  retrievedAt: z.string(),
  confidence: zConfidence,
  evidenceNote: z.string().nullable(),
});
export type Provenance = z.infer<typeof zProvenance>;

/**
 * A money figure as the UI receives it. `cents` is null if and only if status is "unknown".
 * `explanation` carries the reason for unknown values and the method for inferred ones.
 */
export const zFigure = z
  .object({
    status: z.enum(['known', 'stale', 'unknown']),
    cents: zCents.nullable(),
    explanation: z.string().nullable(),
    provenance: zProvenance.nullable(),
    staleDays: z.number().int().nullable(),
  })
  .refine((f) => (f.status === 'unknown') === (f.cents === null), 'Unknown figures have no amount');
export type Figure = z.infer<typeof zFigure>;

export const zRateFigure = z.object({
  status: z.enum(['known', 'stale', 'unknown', 'conflict']),
  bps: zBasisPoints.nullable(),
  explanation: z.string().nullable(),
  provenance: zProvenance.nullable(),
  staleDays: z.number().int().nullable(),
  label: z.string().nullable(),
  /** For conflicts: every competing value. */
  candidates: z
    .array(z.object({ termId: z.string(), bps: zBasisPoints, label: z.string().nullable(), provenance: zProvenance }))
    .default([]),
});
export type RateFigure = z.infer<typeof zRateFigure>;

/** How well the transactions cover a period (see shared/domain/coverage.ts). */
export const zRangeCoverage = z.object({
  status: z.enum(['complete', 'partial', 'none']),
  from: zCalendarDate.nullable(),
  through: zCalendarDate.nullable(),
  missing: z.array(z.string()),
  note: z.string().nullable(),
});

/** First and last day covered by any spending account; null when there are no transactions. */
export const zDataSpan = z.object({ from: zCalendarDate.nullable(), through: zCalendarDate.nullable() });

export type RangeCoverageDto = z.infer<typeof zRangeCoverage>;

/** Sum of figures that says what it left out. */
export const zTotal = z.object({
  cents: zCents,
  unknownCount: z.number().int(),
  staleCount: z.number().int(),
  inferredCount: z.number().int(),
  unknownLabels: z.array(z.string()),
});
export type Total = z.infer<typeof zTotal>;
