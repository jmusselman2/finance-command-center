/**
 * Household configuration: institutions/accounts (last 4 only), income, debts and terms,
 * fixed commitments, giving, subscriptions, goals and sinking funds. Starting terms, not balances.
 * Amounts are integer cents; rates are basis points.
 */
import { z } from 'zod';
import { zAccountRole, zAccountType, zCalendarDate } from './primitives';

const zMask = z.string().regex(/^\d{4}$/u, 'Last 4 digits only');
const zKey = z.string().regex(/^[a-z0-9-]+$/u, 'lowercase-with-dashes');
const zCentsInt = z.number().int();
const zBps = z.number().int().min(0).max(100_000);

export const zHouseholdAccount = z.object({
  key: zKey,
  name: z.string().min(1),
  mask: zMask.nullable(),
  type: zAccountType,
  role: zAccountRole,
  /** true = expected to come from Plaid; false = manual until linked. */
  linked: z.boolean(),
  includeInSafeToSpend: z.boolean().default(false),
  includeInEmergencyReserve: z.boolean().default(false),
  notes: z.string().nullable().default(null),
  /** Manual accounts only: starting balance if known. null = unknown. */
  manualBalanceCents: zCentsInt.nullable().default(null),
  manualBalanceAsOf: zCalendarDate.nullable().default(null),
  unknownReason: z.string().nullable().default(null),
});

export const zHouseholdInstitution = z.object({
  name: z.string().min(1),
  accounts: z.array(zHouseholdAccount).min(1),
});

const zTermSource = z.enum(['plaid', 'manual']);

export const zHouseholdTerm = z.object({
  key: z.enum([
    'purchase_apr',
    'interest_rate',
    'apr',
    'minimum_payment',
    'scheduled_payment',
    'actual_payment',
    'due_day',
    'autopay_day',
    'maturity_date',
    'origination_date',
    'term_months',
    'credit_limit',
    'original_principal',
    'prepayment_penalty',
    'margin_rate',
  ]),
  rateBps: zBps.optional(),
  amountCents: zCentsInt.optional(),
  date: zCalendarDate.optional(),
  int: z.number().int().optional(),
  text: z.string().optional(),
  label: z.string().optional(),
  source: zTermSource.default('manual'),
  confidence: z.enum(['verified', 'user_confirmed', 'conditional', 'inferred']).default('user_confirmed'),
  evidence: z.string().optional(),
});

export const zHouseholdDebt = z.object({
  accountKey: zKey,
  terms: z.array(zHouseholdTerm).default([]),
  promo: z
    .object({
      kind: z.enum(['balance_transfer', 'purchase']),
      rateBps: zBps,
      startedOn: zCalendarDate.nullable(),
      expiresOn: zCalendarDate,
      originalCents: zCentsInt,
      feeCents: zCentsInt.default(0),
      postPromoAprBps: zBps.nullable(),
      plannedMonthlyPaymentCents: zCentsInt.nullable().default(null),
      hasNewPurchases: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  notes: z.string().nullable().default(null),
});

export const zCommitment = z.object({
  key: zKey,
  name: z.string(),
  payee: z.string(),
  amountCents: zCentsInt,
  approximate: z.boolean().default(false),
  cadence: z.enum(['monthly', 'semiannual', 'annual']),
  dayOfMonth: z.number().int().min(1).max(31).nullable(),
  months: z.array(z.number().int().min(1).max(12)).nullable().default(null),
  kind: z.enum(['bill', 'transfer', 'giving', 'loan_payment', 'subscription']),
  categoryId: z.string().nullable(),
  fromAccountKey: zKey.nullable().default(null),
  toAccountKey: zKey.nullable().default(null),
  matchPattern: z.string().nullable().default(null),
  essential: z.boolean().default(true),
  nonNegotiable: z.boolean().default(false),
  sinkingFund: z.boolean().default(false),
});

export const zHouseholdConfig = z.object({
  version: z.literal(1),
  label: z.string(),
  timezone: z.string().default('America/Chicago'),
  institutions: z.array(zHouseholdInstitution),
  income: z.object({
    paycheck: z.object({
      cadenceDays: z.number().int().min(7).max(31).default(14),
      netCents: zCentsInt,
      fixedSplits: z.array(z.object({ accountKey: zKey, amountCents: zCentsInt })),
      remainderAccountKey: zKey.nullable(),
      payrollPattern: z.string().min(1),
      employerName: z.string(),
    }),
    irregular: z.array(
      z.object({ name: z.string(), month: z.number().int().min(1).max(12), expectedCents: zCentsInt.nullable(), year: z.number().int().nullable() }),
    ),
    interest: z.array(z.object({ accountKey: zKey, cadence: z.literal('monthly'), variable: z.boolean() })),
  }),
  debts: z.array(zHouseholdDebt),
  commitments: z.array(zCommitment),
  giving: z.object({
    recipient: z.string(),
    monthlyCommitmentCents: zCentsInt,
    giftsCents: z.array(zCentsInt),
    dayRange: z.tuple([z.number().int(), z.number().int()]),
    nonNegotiable: z.literal(true),
    matchPattern: z.string(),
  }),
  subscriptions: z.array(
    z.object({ name: z.string(), cadence: z.enum(['monthly', 'annual', 'on_off']), matchPattern: z.string().nullable().default(null) }),
  ),
  emergencyReserve: z.object({ targetMonths: z.number().int().min(1), strongMonths: z.number().int().min(1) }),
  goals: z.array(
    z.object({
      key: zKey,
      name: z.string(),
      kind: z.enum(['emergency_reserve', 'debt_payoff', 'savings', 'sinking_fund']),
      targetCents: zCentsInt.nullable(),
      targetDate: zCalendarDate.nullable(),
      linkedAccountKeys: z.array(zKey).default([]),
      linkedSinkingFundKey: zKey.nullable().default(null),
      notes: z.string().nullable().default(null),
    }),
  ),
  sinkingFunds: z.array(
    z.object({
      key: zKey,
      name: z.string(),
      categoryId: z.string().nullable(),
      targetCents: zCentsInt.nullable(),
      targetNote: z.string().nullable().default(null),
      dueDate: zCalendarDate.nullable(),
      cadenceMonths: z.number().int().nullable().default(null),
      startDate: zCalendarDate,
      linkedAccountKey: zKey.nullable().default(null),
    }),
  ),
  unvaluedAssets: z.array(z.object({ key: zKey, name: z.string(), notes: z.string().nullable() })).default([]),
  unknownLiabilities: z.array(z.object({ key: zKey, institutionName: z.string(), name: z.string(), notes: z.string() })).default([]),
});

export type HouseholdConfig = z.infer<typeof zHouseholdConfig>;
export type HouseholdConfigInput = z.input<typeof zHouseholdConfig>;
