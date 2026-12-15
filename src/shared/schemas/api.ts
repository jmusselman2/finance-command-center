/**
 * Every API request and response shape. The server builds these; the web app parses every
 * response with them (lib/api.ts), so any drift fails loudly.
 */
import { z } from 'zod';
import {
  zAccountRole,
  zAccountType,
  zBasisPoints,
  zCalendarDate,
  zCents,
  zConfidence,
  zDataSpan,
  zFigure,
  zMonthKey,
  zProvenance,
  zRangeCoverage,
  zRateFigure,
  zSide,
  zSource,
  zTotal,
  zTreatment,
} from './primitives';

/* ───────────────────────────── Meta ───────────────────────────── */

export const zMeta = z.object({
  today: zCalendarDate,
  timeZone: z.string(),
  mode: z.enum(['demo', 'live', 'empty']),
  demoData: z.boolean(),
  plaid: z.object({ configured: z.boolean(), environment: z.enum(['sandbox', 'production']) }),
  householdSource: z.enum(['local', 'example', 'none']),
  lastSyncAt: z.string().nullable(),
  version: z.string(),
});
export type Meta = z.infer<typeof zMeta>;

/* ─────────────────────────── Categories ─────────────────────────── */

export const zCategory = z.object({
  id: z.string(),
  name: z.string(),
  groupName: z.string(),
  treatment: zTreatment,
  colorIndex: z.number().int().min(0).max(13).nullable(),
  icon: z.string(),
  isEssential: z.boolean(),
  isGiving: z.boolean(),
  isSystem: z.boolean(),
  archived: z.boolean(),
});
export type Category = z.infer<typeof zCategory>;

export const zCategoryInput = z.object({
  name: z.string().trim().min(1, 'Name is required').max(40),
  groupName: z.string().trim().min(1, 'Group is required').max(40),
  treatment: zTreatment,
  colorIndex: z.number().int().min(0).max(13).nullable(),
  icon: z.string().min(1),
  isEssential: z.boolean(),
});
export type CategoryInput = z.infer<typeof zCategoryInput>;

export const zMerchantRule = z.object({
  id: z.string(),
  matchType: z.enum(['contains', 'equals']),
  pattern: z.string(),
  categoryId: z.string(),
  createdAt: z.string(),
});
export type MerchantRule = z.infer<typeof zMerchantRule>;

export const zMerchantRuleInput = z.object({
  matchType: z.enum(['contains', 'equals']),
  pattern: z.string().trim().min(2, 'At least 2 characters').max(80),
  categoryId: z.string().min(1, 'Pick a category'),
  applyToExisting: z.boolean().default(true),
});
export type MerchantRuleInput = z.input<typeof zMerchantRuleInput>;

/* ──────────────────────────── Accounts ──────────────────────────── */

export const zAccountSummary = z.object({
  id: z.string(),
  institutionId: z.string().nullable(),
  institutionName: z.string(),
  name: z.string(),
  mask: z.string().nullable(),
  type: zAccountType,
  role: zAccountRole,
  side: zSide,
  isManual: z.boolean(),
  linkPrompt: z.boolean(),
  includeInSafeToSpend: z.boolean(),
  includeInEmergencyReserve: z.boolean(),
  supersededBy: z.object({ id: z.string(), label: z.string() }).nullable(),
  retiredAt: z.string().nullable(),
  notes: z.string().nullable(),
  balance: zFigure,
});
export type AccountSummary = z.infer<typeof zAccountSummary>;

export const zInstitutionSummary = z.object({
  id: z.string().nullable(),
  name: z.string(),
  provider: z.enum(['plaid', 'manual', 'demo']),
  status: z.enum(['ok', 'relink_required', 'error', 'never_synced']),
  statusMessage: z.string().nullable(),
  lastSuccessfulSyncAt: z.string().nullable(),
  accounts: z.array(zAccountSummary),
});
export type InstitutionSummary = z.infer<typeof zInstitutionSummary>;

export const zMergeSuggestion = z.object({
  manualAccountId: z.string(),
  manualLabel: z.string(),
  linkedAccountId: z.string(),
  linkedLabel: z.string(),
});

export const zAccountsResponse = z.object({
  institutions: z.array(zInstitutionSummary),
  mergeSuggestions: z.array(zMergeSuggestion),
  retired: z.array(zAccountSummary),
});
export type AccountsResponse = z.infer<typeof zAccountsResponse>;

export const zManualAccountInput = z.object({
  institutionName: z.string().trim().min(1, 'Institution is required').max(60),
  name: z.string().trim().min(1, 'Name is required').max(60),
  mask: z
    .string()
    .trim()
    .regex(/^(\d{4})?$/u, 'Last 4 digits only')
    .transform((v) => (v === '' ? null : v)),
  type: zAccountType,
  role: zAccountRole,
  notes: z.string().max(500).transform((v) => (v.trim() === '' ? null : v.trim())),
  includeInSafeToSpend: z.boolean(),
  includeInEmergencyReserve: z.boolean(),
});
export type ManualAccountInput = z.input<typeof zManualAccountInput>;
export type ManualAccountValues = z.output<typeof zManualAccountInput>;

export const zBalanceUpdateInput = z
  .object({
    known: z.boolean(),
    amount: z.string(),
    asOf: zCalendarDate,
    evidenceNote: z.string().max(200),
    confidence: zConfidence,
    unknownReason: z.string().max(200),
  })
  .superRefine((v, ctx) => {
    if (v.known && !/^[-−]?\$?\s*(\d{1,3}(,\d{3})+|\d+)?(\.\d{0,2})?$/u.test(v.amount.trim())) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Enter an amount like 1,234.56' });
    }
    if (v.known && v.amount.trim() === '') ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Amount is required' });
    if (!v.known && v.unknownReason.trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['unknownReason'], message: 'Say why it is unknown' });
    }
  });
export type BalanceUpdateInput = z.infer<typeof zBalanceUpdateInput>;

export const zTerm = z.object({
  id: z.string(),
  accountId: z.string(),
  key: z.string(),
  keyLabel: z.string(),
  display: z.string(),
  rateBps: zBasisPoints.nullable(),
  amountCents: zCents.nullable(),
  dateValue: zCalendarDate.nullable(),
  intValue: z.number().int().nullable(),
  textValue: z.string().nullable(),
  label: z.string().nullable(),
  status: z.enum(['active', 'superseded']),
  provenance: zProvenance,
  stale: z.boolean(),
  staleDays: z.number().int().nullable(),
});
export type Term = z.infer<typeof zTerm>;

export const zTermInput = z.object({
  key: z.string().min(1),
  value: z.string().trim().min(1, 'Value is required'),
  label: z.string().max(80),
  asOf: zCalendarDate,
  confidence: zConfidence,
  evidenceNote: z.string().max(200),
});
export type TermInput = z.infer<typeof zTermInput>;

export const zConflict = z.object({
  accountId: z.string(),
  accountLabel: z.string(),
  key: z.string(),
  keyLabel: z.string(),
  terms: z.array(zTerm),
});
export type Conflict = z.infer<typeof zConflict>;

export const zAccountDetail = z.object({
  account: zAccountSummary,
  terms: z.array(zTerm),
  conflicts: z.array(zConflict),
  balanceHistory: z.array(z.object({ date: zCalendarDate, cents: zCents.nullable(), source: zSource })),
});
export type AccountDetail = z.infer<typeof zAccountDetail>;

/* ─────────────────────────── Transactions ─────────────────────────── */

export const zTransactionRow = z.object({
  id: z.string(),
  accountId: z.string(),
  accountLabel: z.string(),
  date: zCalendarDate,
  merchantName: z.string(),
  description: z.string(),
  amountCents: zCents,
  pending: z.boolean(),
  categoryId: z.string().nullable(),
  categorySource: z.string().nullable(),
  treatment: z.enum(['expense', 'income', 'transfer', 'uncategorized']),
  tags: z.array(z.string()),
  notes: z.string().nullable(),
  parentId: z.string().nullable(),
  isSplitParent: z.boolean(),
  transferMatchId: z.string().nullable(),
  irregular: z.boolean(),
  /** Flagged before this version tracked who set the flag: kept, but listed until reviewed. */
  irregularReviewPending: z.boolean(),
  importBatchId: z.string().nullable(),
  unusual: z.boolean(),
  reviewedAt: z.string().nullable(),
});
export type TransactionRow = z.infer<typeof zTransactionRow>;

export const zTransactionFilters = z.object({
  search: z.string().default(''),
  from: zCalendarDate.nullable().default(null),
  to: zCalendarDate.nullable().default(null),
  accountIds: z.array(z.string()).default([]),
  categoryIds: z.array(z.string()).default([]),
  minAmount: z.string().default(''),
  maxAmount: z.string().default(''),
  uncategorizedOnly: z.boolean().default(false),
  showTransfers: z.boolean().default(true),
  pendingOnly: z.boolean().default(false),
  irregularReviewOnly: z.boolean().default(false),
});
export type TransactionFilters = z.infer<typeof zTransactionFilters>;

export const zTransactionsResponse = z.object({
  rows: z.array(zTransactionRow),
  totalCount: z.number().int(),
  netCents: zCents,
});
export type TransactionsResponse = z.infer<typeof zTransactionsResponse>;

export const zTransactionPatch = z.object({
  categoryId: z.string().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(10).optional(),
  merchantName: z.string().trim().min(1).max(80).optional(),
  reviewed: z.boolean().optional(),
  irregular: z.boolean().optional(),
});
export type TransactionPatch = z.infer<typeof zTransactionPatch>;

export const zBulkCategoryInput = z.object({ ids: z.array(z.string()).min(1), categoryId: z.string().nullable() });

export const zSplitInput = z.object({
  parts: z
    .array(z.object({ amount: z.string().min(1), categoryId: z.string().min(1), notes: z.string().max(200).default('') }))
    .min(2, 'A split needs at least two parts'),
});
export type SplitInput = z.input<typeof zSplitInput>;

export const zTransferMatchInput = z.object({ transactionIds: z.array(z.string()).min(2) });

export const zSavedView = z.object({ id: z.string(), name: z.string(), filters: zTransactionFilters });
export type SavedView = z.infer<typeof zSavedView>;

/* ──────────────────────────── Overview ──────────────────────────── */

export const zAttentionItem = z.object({
  id: z.string(),
  kind: z.enum([
    'relink',
    'conflict',
    'promo_off_pace',
    'bill_before_payday',
    'budget_over',
    'uncategorized',
    'subscription_change',
    'unusual_transaction',
    'stale_manual',
    'unknown_balance',
    'merge_account',
    'data_gap',
    'irregular_review',
  ]),
  severity: z.enum(['high', 'medium', 'low']),
  title: z.string(),
  reason: z.string(),
  action: z.object({ label: z.string(), href: z.string() }),
  rank: z.number(),
});
export type AttentionItem = z.infer<typeof zAttentionItem>;

export const zSafeToSpend = z.object({
  figure: zFigure,
  nextPayday: zCalendarDate.nullable(),
  daysUntilPayday: z.number().int().nullable(),
  lines: z.array(
    z.object({
      label: z.string(),
      detail: z.string().nullable(),
      amount: zCents,
      kind: z.enum(['cash', 'obligation', 'reserve', 'result']),
    }),
  ),
  cashAsOf: zCalendarDate.nullable(),
  /** What the figure can't account for because the data is old. */
  caveat: z.string().nullable(),
  reserve: z.object({ target: zCents.nullable(), held: zCents.nullable(), gap: zCents.nullable() }).nullable(),
});
export type SafeToSpend = z.infer<typeof zSafeToSpend>;

export const zMonthCashFlow = z.object({
  month: zMonthKey,
  coverage: zRangeCoverage,
  income: zCents.nullable(),
  irregularIncome: zCents.nullable(),
  spending: zCents.nullable(),
  net: zCents.nullable(),
  byGroup: z.record(z.string(), zCents),
  byCategory: z.record(z.string(), zCents),
});
export type MonthCashFlowDto = z.infer<typeof zMonthCashFlow>;

export const zTimelineEvent = z.object({
  date: zCalendarDate,
  kind: z.enum(['bill', 'transfer', 'payday', 'giving', 'loan_payment', 'card_payment', 'subscription']),
  label: z.string(),
  amount: zCents.nullable(),
  approximate: z.boolean(),
  /** Null = there is no data to tell. */
  paid: z.boolean().nullable(),
});
export type TimelineEvent = z.infer<typeof zTimelineEvent>;

/** Change between two dates, from accounts with a balance recorded on both sides. */
export const zBalanceChange = z.object({
  amount: zCents.nullable(),
  from: zCalendarDate,
  to: zCalendarDate.nullable(),
  compared: z.number().int(),
  leftOut: z.number().int(),
});
export type BalanceChangeDto = z.infer<typeof zBalanceChange>;

/** When the balances behind a total were recorded, ignoring empty accounts. */
export const zRecordedRange = z.object({ oldest: zCalendarDate, newest: zCalendarDate }).nullable();

export const zOverview = z.object({
  dataSpan: zDataSpan,
  netWorth: z.object({
    total: zTotal,
    liabilities: zTotal,
    assets: zTotal,
    net: zCents,
    recorded: zRecordedRange,
    change: zBalanceChange,
  }),
  safeToSpend: zSafeToSpend,
  monthSpending: z.object({
    month: zMonthKey,
    coverage: zRangeCoverage,
    spent: zCents.nullable(),
    pendingIncluded: zCents,
    budget: zCents.nullable(),
    /** Spending in the categories that have a budget: what the budget is measured against. */
    budgetedSpent: zCents.nullable(),
    /** The budget plus what rolled over into it. Null without a budget or when a rollover is unknown. */
    available: zCents.nullable(),
    paceTarget: zCents.nullable(),
    paceStatus: z.enum(['under', 'on_pace', 'over_pace', 'over', 'no_budget', 'unknown']),
    dayOfMonth: z.number().int(),
    daysInMonth: z.number().int(),
  }),
  debt: z.object({ total: zTotal, recorded: zRecordedRange, change: zBalanceChange, marginExcluded: zCents }),
  attention: z.array(zAttentionItem),
  cashFlow: z.array(zMonthCashFlow),
  categorySpending: z.array(z.object({ categoryId: z.string(), cents: zCents })),
  timeline: z.array(zTimelineEvent),
  /** Monthly commitments with no due day, so they can't be placed on the timeline. */
  undated: z.array(zTimelineEvent.omit({ date: true })),
});
export type Overview = z.infer<typeof zOverview>;

/* ──────────────────────────── Cash flow ──────────────────────────── */

export const zSankey = z.object({
  nodes: z.array(z.object({ name: z.string(), kind: z.enum(['source', 'hub', 'spending', 'giving', 'debt', 'saved']), groupName: z.string().nullable() })),
  links: z.array(z.object({ source: z.number().int(), target: z.number().int(), value: zCents })),
  drawnFromSavings: zCents,
  saved: zCents,
});

export const zCashFlowResponse = z.object({
  months: z.array(zMonthCashFlow),
  selectedMonth: zMonthKey,
  dataSpan: zDataSpan,
  sankey: zSankey,
  debtPayments: zCents.nullable(),
  giving: zCents.nullable(),
  groups: z.array(z.object({ name: z.string(), categoryIds: z.array(z.string()) })),
});
export type CashFlowResponse = z.infer<typeof zCashFlowResponse>;

/* ───────────────────────────── Budgets ───────────────────────────── */

export const zBudgetLine = z.object({
  categoryId: z.string(),
  budget: zCents.nullable(),
  rollover: z.boolean(),
  carriedIn: zCents.nullable(),
  available: zCents.nullable(),
  spent: zCents.nullable(),
  remaining: zCents.nullable(),
  usedBps: z.number().int().nullable(),
  paceTarget: zCents.nullable(),
  status: z.enum(['under', 'on_pace', 'over_pace', 'over', 'no_budget', 'unknown']),
  sixMonthAverage: zCents.nullable(),
  averageMonths: z.number().int(),
  lastMonth: zCents.nullable(),
});
export type BudgetLineDto = z.infer<typeof zBudgetLine>;

export const zSinkingFund = z.object({
  id: z.string(),
  name: z.string(),
  categoryId: z.string().nullable(),
  target: zCents.nullable(),
  targetNote: z.string().nullable(),
  dueDate: zCalendarDate.nullable(),
  monthlyAccrual: zCents.nullable(),
  accruedToDate: zCents.nullable(),
  funded: zCents.nullable(),
  fundedSource: z.enum(['linked_account', 'accrual']),
  neededByDue: zCents.nullable(),
  monthsRemaining: z.number().int().nullable(),
  onTrack: z.boolean().nullable(),
});
export type SinkingFundDto = z.infer<typeof zSinkingFund>;

export const zBudgetsResponse = z.object({
  month: zMonthKey,
  coverage: zRangeCoverage,
  isCurrentMonth: z.boolean(),
  dayOfMonth: z.number().int(),
  daysInMonth: z.number().int(),
  lines: z.array(zBudgetLine),
  /** `spent` is every category; `budgetedSpent` only the ones with a budget, which is what `available` is compared with. */
  totals: z.object({ budget: zCents, spent: zCents.nullable(), budgetedSpent: zCents.nullable(), available: zCents.nullable() }),
  sinkingFunds: z.array(zSinkingFund),
  hasPreviousMonthBudgets: z.boolean(),
});
export type BudgetsResponse = z.infer<typeof zBudgetsResponse>;

export const zBudgetUpsert = z.object({
  month: zMonthKey,
  categoryId: z.string(),
  amount: z.string().nullable(),
  rollover: z.boolean(),
});

/* ──────────────────────────── Recurring ──────────────────────────── */

export const zRecurringItem = z.object({
  merchantKey: z.string(),
  displayName: z.string(),
  categoryId: z.string().nullable(),
  cadence: z.enum(['biweekly', 'monthly', 'quarterly', 'semiannual', 'annual', 'usage', 'on_off']),
  cadenceLabel: z.string(),
  occurrences: z.number().int(),
  typicalAmount: zCents,
  lastAmount: zCents,
  lastDate: zCalendarDate,
  firstDate: zCalendarDate,
  nextExpected: zCalendarDate.nullable(),
  /** "late" = its date passed and no charge was seen; "no_data" = nothing covers that date. */
  nextStatus: z.enum(['upcoming', 'late', 'no_data']).nullable(),
  /** Set when a per-year figure adds up less than a year of real charges. */
  annualizedSince: zCalendarDate.nullable(),
  priceIncrease: z.object({ from: zCents, to: zCents }).nullable(),
  stopped: z.boolean(),
  annualized: zCents,
  amountMin: zCents,
  amountMax: zCents,
  status: z.enum(['detected', 'confirmed', 'dismissed']),
  isNew: z.boolean(),
});
export type RecurringItem = z.infer<typeof zRecurringItem>;

export const zRecurringResponse = z.object({
  items: z.array(zRecurringItem),
  /** Days of transactions behind the detection. */
  historyDays: z.number().int(),
  annualizedConfirmed: zCents,
  annualizedAll: zCents,
});
export type RecurringResponse = z.infer<typeof zRecurringResponse>;

export const zRecurringDecisionInput = z.object({ status: z.enum(['confirmed', 'dismissed', 'detected']) });

/* ─────────────────────────────── Debt ─────────────────────────────── */

export const zPromoTracker = z.object({
  promoId: z.string(),
  accountId: z.string(),
  accountLabel: z.string(),
  kind: z.enum(['balance_transfer', 'purchase']),
  rate: zBasisPoints,
  expiresOn: zCalendarDate,
  daysLeft: z.number().int(),
  originalAmount: zCents,
  fee: zCents,
  remaining: zFigure,
  totalCardBalance: zFigure,
  dueDayKnown: z.boolean(),
  dueDayInferred: z.boolean(),
  paymentsRemaining: z.number().int(),
  dueDatesRemaining: z.array(zCalendarDate),
  requiredPayment: zCents.nullable(),
  /** Fully covered months available to judge the pace. */
  historyMonths: z.number().int(),
  recentAveragePayment: zCents.nullable(),
  recentAveragePurchases: zCents.nullable(),
  effectivePromoPaydown: zCents.nullable(),
  projectedBalanceAtExpiry: zCents.nullable(),
  shortfall: zCents,
  status: z.enum(['paid_off', 'on_track', 'at_risk', 'will_miss', 'expired', 'insufficient_history', 'unknown']),
  hasNewPurchases: z.boolean(),
  postPromoApr: zRateFigure,
});
export type PromoTrackerDto = z.infer<typeof zPromoTracker>;

export const zDebtCard = z.object({
  accountId: z.string(),
  label: z.string(),
  institutionName: z.string(),
  name: z.string(),
  mask: z.string().nullable(),
  role: zAccountRole,
  kind: z.enum(['card', 'loan', 'line', 'margin', 'other']),
  balance: zFigure,
  apr: zRateFigure,
  payment: z.object({ amount: zCents.nullable(), label: z.string(), provenance: zProvenance.nullable() }),
  minimumPayment: zCents.nullable(),
  dueDate: zCalendarDate.nullable(),
  dueLabel: z.string(),
  payoffDate: z.string().nullable(),
  payoffNote: z.string().nullable(),
  creditLimit: zCents.nullable(),
  isPaidInFull: z.boolean(),
  hasPromo: z.boolean(),
  notes: z.string().nullable(),
  isPlaceholder: z.boolean(),
});
export type DebtCard = z.infer<typeof zDebtCard>;

export const zAmortizationRow = z.object({
  number: z.number().int(),
  date: zCalendarDate,
  payment: zCents,
  interest: zCents,
  principal: zCents,
  balance: zCents,
});

export const zAmortization = z.object({
  accountId: z.string(),
  label: z.string(),
  ok: z.boolean(),
  message: z.string().nullable(),
  rateUsed: zBasisPoints.nullable(),
  rateNote: z.string().nullable(),
  payment: zCents.nullable(),
  rows: z.array(zAmortizationRow),
  totalInterest: zCents.nullable(),
  payoffDate: zCalendarDate.nullable(),
});
export type AmortizationDto = z.infer<typeof zAmortization>;

export const zPlannerDebt = z.object({
  id: z.string(),
  name: z.string(),
  balance: zCents,
  apr: zBasisPoints,
  aprAssumed: z.boolean(),
  aprNote: z.string().nullable(),
  minimumPayment: zCents,
  promoExpiresOn: zCalendarDate.nullable(),
  postPromoApr: zBasisPoints.nullable(),
});
export type PlannerDebt = z.infer<typeof zPlannerDebt>;

export const zPlannerExclusion = z.object({
  accountId: z.string(),
  label: z.string(),
  balance: zCents.nullable(),
  reason: z.string(),
  /** True = doesn't belong in a payoff plan. False = information is missing, so results are incomplete. */
  intentional: z.boolean(),
});
export type PlannerExclusion = z.infer<typeof zPlannerExclusion>;

export const zDebtResponse = z.object({
  cards: z.array(zDebtCard),
  promos: z.array(zPromoTracker),
  amortizations: z.array(zAmortization),
  planner: z.object({
    debts: z.array(zPlannerDebt),
    excluded: z.array(zPlannerExclusion),
    assumedPostPromoApr: zBasisPoints,
  }),
  totals: z.object({ net: zTotal, gross: zTotal, margin: zCents }),
});
export type DebtResponse = z.infer<typeof zDebtResponse>;

export const zPayoffRequest = z.object({
  strategy: z.enum(['avalanche', 'snowball', 'custom']),
  extraMonthly: z.string(),
  customOrder: z.array(z.string()).default([]),
  assumedPostPromoAprBps: z.number().int().min(0).max(10000),
});
export type PayoffRequest = z.input<typeof zPayoffRequest>;

export const zPayoffStrategyResult = z.object({
  strategy: z.enum(['avalanche', 'snowball', 'custom']),
  totalInterest: zCents,
  totalPaid: zCents,
  debtFreeMonth: zMonthKey.nullable(),
  neverPaysOff: z.boolean(),
  payoffMonthByDebt: z.record(z.string(), zMonthKey.nullable()),
  series: z.array(z.object({ month: zMonthKey, balances: z.record(z.string(), zCents), total: zCents })),
});
export type PayoffStrategyResult = z.infer<typeof zPayoffStrategyResult>;

export const zPayoffResponse = z.object({ results: z.array(zPayoffStrategyResult), startMonth: zMonthKey });
export type PayoffResponse = z.infer<typeof zPayoffResponse>;

/* ─────────────────────────── Investments ─────────────────────────── */

export const zHoldingRow = z.object({
  id: z.string(),
  symbol: z.string().nullable(),
  name: z.string(),
  securityType: z.string(),
  quantity: z.string(),
  priceDollars: z.string().nullable(),
  priceAsOf: zCalendarDate.nullable(),
  value: zCents,
  costBasis: zCents.nullable(),
  unrealized: zCents.nullable(),
});

export const zInvestmentAccount = z.object({
  accountId: z.string(),
  label: z.string(),
  role: zAccountRole,
  balance: zFigure,
  holdings: z.array(zHoldingRow),
  margin: z
    .object({
      grossHoldings: zCents,
      negativeCash: zCents,
      netEquity: zCents,
      accountBalance: zCents.nullable(),
      difference: zCents.nullable(),
      rate: zRateFigure,
    })
    .nullable(),
  holdingsTotal: zCents,
  reconciles: z.boolean().nullable(),
});
export type InvestmentAccountDto = z.infer<typeof zInvestmentAccount>;

export const zInvestmentsResponse = z.object({
  accounts: z.array(zInvestmentAccount),
  allocation: z.array(z.object({ bucket: z.enum(['retirement', 'taxable', 'crypto']), total: zTotal })),
  total: zTotal,
});
export type InvestmentsResponse = z.infer<typeof zInvestmentsResponse>;

/* ──────────────────────────── Net worth ──────────────────────────── */

export const zNetWorthResponse = z.object({
  mode: z.enum(['net', 'gross']),
  assets: zTotal,
  liabilities: zTotal,
  net: zCents,
  series: z.array(
    z.object({
      date: zCalendarDate,
      groups: z.record(z.string(), zCents),
      assets: zCents,
      liabilities: zCents,
      net: zCents,
      unknownCount: z.number().int(),
      /** Accounts counted today that had no balance yet on this date. */
      untrackedCount: z.number().int(),
    }),
  ),
  rows: z.array(
    z.object({
      accountId: z.string(),
      label: z.string(),
      side: zSide,
      group: z.string(),
      figure: zFigure,
      change1m: zCents.nullable(),
      change3m: zCents.nullable(),
      change1y: zCents.nullable(),
      /** Set when the newest balance is old, so the changes above stop there rather than today. */
      changesEnd: zCalendarDate.nullable(),
      isMarginLine: z.boolean(),
    }),
  ),
  unvalued: z.array(z.object({ accountId: z.string(), label: z.string(), side: zSide, reason: z.string() })),
  excluded: z.array(z.object({ accountId: z.string(), label: z.string(), reason: z.string() })),
});
export type NetWorthResponse = z.infer<typeof zNetWorthResponse>;

/* ────────────────────────────── Goals ────────────────────────────── */

export const zGoal = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['emergency_reserve', 'debt_payoff', 'savings', 'sinking_fund']),
  target: zFigure,
  targetDate: zCalendarDate.nullable(),
  current: zFigure,
  progressBps: z.number().int().nullable(),
  requiredMonthly: zCents.nullable(),
  currentPace: zCents.nullable(),
  projectedCompletion: z.string().nullable(),
  /** "assumed" = there is a plan, but nothing shows the money was set aside. */
  status: z.enum(['on_track', 'behind', 'complete', 'needs_target', 'assumed', 'unknown']),
  statusDetail: z.string(),
  links: z.array(z.string()),
  notes: z.string().nullable(),
  contributions: z.array(z.object({ id: z.string(), date: zCalendarDate, amount: zCents, note: z.string().nullable() })),
  strongTarget: zCents.nullable(),
});
export type GoalDto = z.infer<typeof zGoal>;

export const zGoalsResponse = z.object({
  goals: z.array(zGoal),
  essentialMonthly: zFigure,
  essentialBreakdown: z.array(z.object({ label: z.string(), amount: zCents, basis: z.string() })),
});
export type GoalsResponse = z.infer<typeof zGoalsResponse>;

export const zGoalInput = z.object({
  name: z.string().trim().min(1, 'Name is required').max(60),
  kind: z.enum(['savings', 'sinking_fund', 'debt_payoff']),
  target: z.string(),
  targetDate: z.union([zCalendarDate, z.literal('')]),
  linkedAccountIds: z.array(z.string()),
  notes: z.string().max(300),
});
export type GoalInput = z.infer<typeof zGoalInput>;

export const zContributionInput = z.object({
  date: zCalendarDate,
  amount: z.string().min(1, 'Amount is required'),
  note: z.string().max(200),
});

/* ───────────────────────────── Giving ───────────────────────────── */

export const zGivingResponse = z.object({
  recipient: z.string(),
  monthlyCommitment: zCents,
  months: z.array(z.object({ month: zMonthKey, coverage: zRangeCoverage, committed: zCents, primary: zCents.nullable(), other: zCents.nullable(), gifts: z.number().int() })),
  /** Giving this year on the days that have data. Null when none do. */
  yearToDate: zCents.nullable(),
  /** "Year to date", or the dates actually covered. */
  yearLabel: z.string(),
  /** Gifts against the commitment, using only fully covered months. Null when there are none. */
  compared: z.object({ label: z.string(), given: zCents, committed: zCents }).nullable(),
  percentOfNet: z.number().int().nullable(),
  percentOfGross: z.number().int().nullable(),
  grossIncomeKnown: z.boolean(),
  netIncomeYtd: zCents,
  recent: z.array(z.object({ id: z.string(), date: zCalendarDate, payee: z.string(), amount: zCents, toPrimary: z.boolean() })),
  thisMonthStatus: z.enum(['complete', 'partial', 'not_yet', 'unknown']),
});
export type GivingResponse = z.infer<typeof zGivingResponse>;

/* ─────────────────────────── Weekly review ─────────────────────────── */

export const zReviewAction = z.object({ id: z.string(), label: z.string(), href: z.string(), done: z.boolean() });

export const zWeeklyReview = z.object({
  weekStart: zCalendarDate,
  weekEnd: zCalendarDate,
  generatedOn: zCalendarDate,
  lastReview: z.object({ weekEnd: zCalendarDate, completedAt: z.string().nullable() }).nullable(),
  coverage: zRangeCoverage,
  /** Where the week's transactions come from. Null when there are none to speak of. */
  moneySource: z.enum(['linked', 'imported', 'linked and imported']).nullable(),
  moneyIn: zCents.nullable(),
  moneyOut: zCents.nullable(),
  typicalIn: zCents.nullable(),
  typicalOut: zCents.nullable(),
  /** Fully covered weeks behind the typical week. */
  typicalWeeks: z.number().int(),
  irregularIn: zCents,
  transfersOut: zCents.nullable(),
  loanPayments: zCents.nullable(),
  topSpends: z.array(z.object({ id: z.string(), date: zCalendarDate, merchant: z.string(), categoryId: z.string().nullable(), amount: zCents })),
  budget: z.object({
    month: zMonthKey,
    coverage: zRangeCoverage,
    spent: zCents.nullable(),
    /** Spending in the categories that have a budget: what `budget` is compared with. */
    budgetedSpent: zCents.nullable(),
    budget: zCents.nullable(),
    overCategories: z.array(z.object({ categoryId: z.string(), spent: zCents, available: zCents })),
  }),
  /**
   * Debts with no balance since the baseline, labelled with their date. `carriedForward` ones are recent
   * enough to count as unchanged; any `tooOld` one makes `change` unknown.
   */
  debt: z.object({ total: zTotal, change: zCents.nullable(), carriedForward: z.array(z.string()), tooOld: z.array(z.string()), promo: z.object({ label: z.string(), status: z.string(), requiredPayment: zCents.nullable() }).nullable() }),
  balanceChanges: z.array(z.object({ accountId: z.string(), label: z.string(), side: zSide, before: zFigure, after: zFigure, change: zCents.nullable() })),
  dataQuality: z.array(z.object({ label: z.string(), detail: z.string() })),
  actions: z.array(zReviewAction),
  significant: z.boolean(),
  significantReasons: z.array(z.string()),
  unresolvedQuestions: z.array(z.string()),
  netWorth: zTotal,
});
export type WeeklyReview = z.infer<typeof zWeeklyReview>;

export const zReviewCompleteInput = z.object({ actions: z.array(zReviewAction) });

/* ───────────────────────────── Settings ───────────────────────────── */

export const zAppSettings = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  staleness: z.object({
    linkedBalanceDays: z.number().int().min(1).max(60),
    manualBalanceDays: z.number().int().min(1).max(365),
    manualTermDays: z.number().int().min(1).max(730),
  }),
  attention: z.object({
    budgetWarnBps: z.number().int().min(5000).max(10000),
    budgetMinDaysLeft: z.number().int().min(0).max(28),
    unusualMultipleTenths: z.number().int().min(15).max(100),
  }),
  review: z.object({
    weekStartDay: z.number().int().min(0).max(6),
    detailedSpendingChangeBps: z.number().int().min(500).max(20000),
    detailedBalanceChangeCents: z.number().int().min(1000),
    detailedDebtChangeCents: z.number().int().min(1000),
  }),
  safeToSpend: z.object({ includeEmergencyReserve: z.boolean() }),
});
export type AppSettings = z.infer<typeof zAppSettings>;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  staleness: { linkedBalanceDays: 31, manualBalanceDays: 31, manualTermDays: 90 },
  attention: { budgetWarnBps: 9000, budgetMinDaysLeft: 7, unusualMultipleTenths: 25 },
  review: { weekStartDay: 1, detailedSpendingChangeBps: 2500, detailedBalanceChangeCents: 100000, detailedDebtChangeCents: 50000 },
  safeToSpend: { includeEmergencyReserve: true },
};

/* ────────────────────────────── Import ────────────────────────────── */

export const zCsvMapping = z.object({
  dateColumn: z.string().min(1),
  descriptionColumn: z.string().min(1),
  amountColumn: z.string().nullable(),
  debitColumn: z.string().nullable(),
  creditColumn: z.string().nullable(),
  dateFormat: z.enum(['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'M/D/YYYY']),
  /** "inflow_positive": +100 is money in. "outflow_positive": +100 is money out (card statements). */
  signConvention: z.enum(['inflow_positive', 'outflow_positive']),
  hasHeader: z.boolean(),
});
export type CsvMapping = z.infer<typeof zCsvMapping>;

export const zImportPreviewRequest = z.object({
  fileName: z.string().min(1),
  content: z.string().min(1).max(10_000_000),
  accountId: z.string().min(1),
  mapping: zCsvMapping.nullable(),
  /** Dates the file accounts for. Default: its first and last transaction. */
  coversFrom: zCalendarDate.nullish(),
  coversThrough: zCalendarDate.nullish(),
});
export type ImportPreviewRequest = z.infer<typeof zImportPreviewRequest>;

export const zImportRow = z.object({
  date: zCalendarDate,
  description: z.string(),
  amountCents: zCents,
  externalId: z.string().nullable(),
  dedupeHash: z.string(),
  duplicate: z.boolean(),
  categoryId: z.string().nullable(),
});
export type ImportRow = z.infer<typeof zImportRow>;

export const zImportPreview = z.object({
  format: z.enum(['csv', 'ofx']),
  headers: z.array(z.string()),
  rows: z.array(zImportRow),
  errors: z.array(z.object({ line: z.number().int(), message: z.string() })),
  coversFrom: zCalendarDate.nullable(),
  coversThrough: zCalendarDate.nullable(),
  newCount: z.number().int(),
  duplicateCount: z.number().int(),
});
export type ImportPreview = z.infer<typeof zImportPreview>;

export const zImportBatch = z.object({
  id: z.string(),
  createdAt: z.string(),
  fileName: z.string(),
  format: z.enum(['csv', 'ofx', 'json']),
  accountLabel: z.string(),
  rowCount: z.number().int(),
  duplicateCount: z.number().int(),
  status: z.enum(['committed', 'undone']),
  /** A dashboard file can only be undone while it is the newest one. */
  canUndo: z.boolean(),
});
export type ImportBatch = z.infer<typeof zImportBatch>;

/** A ChatGPT dashboard JSON file. It names its own accounts, so there is nothing to choose. */
export const zSnapshotRequest = z.object({ fileName: z.string().min(1), content: z.string().min(1).max(10_000_000) });
export type SnapshotRequest = z.infer<typeof zSnapshotRequest>;

export const zSnapshotAccountPreview = z.object({
  fileLabel: z.string(),
  /** The app's account. Null when the file's account is skipped. */
  accountLabel: z.string().nullable(),
  skipReason: z.string().nullable(),
  balance: z
    .object({
      /** refreshed = same amount, newer date. kept = the app's figure stays although the file differs. */
      status: z.enum(['changed', 'refreshed', 'same', 'kept', 'unknown']),
      beforeCents: zCents.nullable(),
      beforeAsOf: zCalendarDate.nullable(),
      afterCents: zCents.nullable(),
      afterAsOf: zCalendarDate.nullable(),
    })
    .nullable(),
  details: z.array(z.object({ label: z.string(), before: z.string().nullable(), after: z.string() })),
  newTransactions: z.number().int(),
  holdingsReplaced: z.boolean(),
});
export type SnapshotAccountPreview = z.infer<typeof zSnapshotAccountPreview>;

export const zSnapshotPreview = z.object({
  snapshotDate: zCalendarDate,
  /** Dated before the newest file already imported, so only missing transactions and history are added. */
  older: z.boolean(),
  hasChanges: z.boolean(),
  accounts: z.array(zSnapshotAccountPreview),
  newCount: z.number().int(),
  duplicateCount: z.number().int(),
  pendingSkipped: z.number().int(),
  skippedAccountTransactions: z.number().int(),
  holdingsReplaced: z.number().int(),
  newTransactions: z.array(z.object({ key: z.string(), date: zCalendarDate, accountLabel: z.string(), description: z.string(), amountCents: zCents, categoryId: z.string().nullable() })),
  categoryChanges: z.array(
    z.object({ transactionId: z.string(), date: zCalendarDate, description: z.string(), amountCents: zCents, beforeCategoryId: z.string().nullable(), afterCategoryId: z.string() }),
  ),
  warnings: z.array(z.string()),
});
export type SnapshotPreview = z.infer<typeof zSnapshotPreview>;

export const zSnapshotCommitResult = z.object({
  importId: z.string(),
  added: z.number().int(),
  balances: z.number().int(),
  categories: z.number().int(),
});
export type SnapshotCommitResult = z.infer<typeof zSnapshotCommitResult>;

export const zImportMapping = z.object({ id: z.string(), name: z.string(), mapping: zCsvMapping });
export type ImportMapping = z.infer<typeof zImportMapping>;

/* ─────────────────────────────── Sync ─────────────────────────────── */

export const zSyncResult = z.object({
  institutions: z.array(
    z.object({ id: z.string(), name: z.string(), ok: z.boolean(), added: z.number().int(), modified: z.number().int(), removed: z.number().int(), message: z.string().nullable() }),
  ),
});
export type SyncResult = z.infer<typeof zSyncResult>;

export const zOk = z.object({ ok: z.literal(true) });
export const zApiError = z.object({ error: z.string(), details: z.unknown().optional() });
