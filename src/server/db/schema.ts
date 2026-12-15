/**
 * Drizzle schema. Money columns are INTEGER cents and end in `_cents`; rates are INTEGER
 * basis points and end in `_bps`; calendar dates are TEXT "YYYY-MM-DD"; instants are ISO TEXT.
 * SQL migrations are generated into ./migrations with `npm run db:generate`.
 */
import { sql } from 'drizzle-orm';
import type { CalendarDate } from '@shared/dates/calendar';
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const bool = (name: string) => integer(name, { mode: 'boolean' });

export const SOURCES = ['plaid', 'manual', 'import', 'derived'] as const;
export const CONFIDENCES = ['verified', 'user_confirmed', 'conditional', 'inferred'] as const;

const provenanceColumns = {
  source: text('source', { enum: SOURCES }).notNull(),
  asOf: text('as_of').$type<CalendarDate>().notNull(),
  retrievedAt: text('retrieved_at').notNull(),
  confidence: text('confidence', { enum: CONFIDENCES }).notNull(),
  evidenceNote: text('evidence_note'),
};

export const institutions = sqliteTable('institutions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  provider: text('provider', { enum: ['plaid', 'manual', 'demo'] }).notNull(),
  providerItemId: text('provider_item_id'),
  providerInstitutionId: text('provider_institution_id'),
  accessTokenEncrypted: text('access_token_encrypted'),
  cursor: text('cursor'),
  status: text('status', { enum: ['ok', 'relink_required', 'error', 'never_synced'] })
    .notNull()
    .default('never_synced'),
  statusMessage: text('status_message'),
  lastSuccessfulSyncAt: text('last_successful_sync_at'),
  lastAttemptAt: text('last_attempt_at'),
  isDemo: bool('is_demo').notNull().default(false),
  createdAt: text('created_at').notNull(),
});

export const ACCOUNT_TYPES = ['depository', 'credit', 'loan', 'investment', 'other'] as const;
export const ACCOUNT_ROLES = [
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
] as const;

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    institutionId: text('institution_id').references(() => institutions.id),
    institutionName: text('institution_name').notNull(),
    providerAccountId: text('provider_account_id'),
    configKey: text('config_key'),
    name: text('name').notNull(),
    officialName: text('official_name'),
    mask: text('mask'),
    type: text('type', { enum: ACCOUNT_TYPES }).notNull(),
    subtype: text('subtype'),
    role: text('role', { enum: ACCOUNT_ROLES }).notNull(),
    side: text('side', { enum: ['asset', 'liability'] }).notNull(),
    isManual: bool('is_manual').notNull(),
    includeInSafeToSpend: bool('include_in_safe_to_spend').notNull().default(false),
    includeInEmergencyReserve: bool('include_in_emergency_reserve').notNull().default(false),
    linkPrompt: bool('link_prompt').notNull().default(false),
    supersededByAccountId: text('superseded_by_account_id'),
    retiredAt: text('retired_at'),
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
    isDemo: bool('is_demo').notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('accounts_provider_account_id').on(t.providerAccountId)],
);

/** Exactly one current balance per account. Liabilities are stored as a positive amount owed. */
export const accountBalances = sqliteTable('account_balances', {
  accountId: text('account_id')
    .primaryKey()
    .references(() => accounts.id),
  amountCents: integer('amount_cents'),
  unknownReason: text('unknown_reason'),
  availableCents: integer('available_cents'),
  includesPending: bool('includes_pending').notNull().default(true),
  ...provenanceColumns,
});

export const balanceSnapshots = sqliteTable(
  'balance_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    date: text('date').$type<CalendarDate>().notNull(),
    amountCents: integer('amount_cents'),
    source: text('source', { enum: SOURCES }).notNull(),
    confidence: text('confidence', { enum: CONFIDENCES }).notNull(),
    retrievedAt: text('retrieved_at').notNull(),
  },
  (t) => [uniqueIndex('balance_snapshots_account_date').on(t.accountId, t.date)],
);

export const TERM_KEYS = [
  'purchase_apr',
  'interest_rate',
  'apr',
  'minimum_payment',
  'scheduled_payment',
  'actual_payment',
  'due_day',
  'autopay_day',
  'next_due_date',
  'maturity_date',
  'origination_date',
  'term_months',
  'credit_limit',
  'last_statement_balance',
  'last_statement_date',
  'original_principal',
  'prepayment_penalty',
  'margin_rate',
] as const;

export const accountTerms = sqliteTable(
  'account_terms',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    key: text('key', { enum: TERM_KEYS }).notNull(),
    rateBps: integer('rate_bps'),
    amountCents: integer('amount_cents'),
    dateValue: text('date_value').$type<CalendarDate>(),
    intValue: integer('int_value'),
    textValue: text('text_value'),
    label: text('label'),
    status: text('status', { enum: ['active', 'superseded'] })
      .notNull()
      .default('active'),
    isDemo: bool('is_demo').notNull().default(false),
    ...provenanceColumns,
  },
  (t) => [index('account_terms_account').on(t.accountId, t.key)],
);

export const promos = sqliteTable('promos', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id),
  kind: text('kind', { enum: ['balance_transfer', 'purchase'] }).notNull(),
  rateBps: integer('rate_bps').notNull(),
  startedOn: text('started_on').$type<CalendarDate>(),
  expiresOn: text('expires_on').$type<CalendarDate>().notNull(),
  originalAmountCents: integer('original_amount_cents').notNull(),
  feeCents: integer('fee_cents').notNull().default(0),
  /** Statement-reported promo balance, if known. Otherwise the promo portion is inferred. */
  remainingCents: integer('remaining_cents'),
  remainingAsOf: text('remaining_as_of').$type<CalendarDate>(),
  remainingConfidence: text('remaining_confidence', { enum: CONFIDENCES }),
  postPromoAprBps: integer('post_promo_apr_bps'),
  plannedMonthlyPaymentCents: integer('planned_monthly_payment_cents'),
  evidenceNote: text('evidence_note'),
  isDemo: bool('is_demo').notNull().default(false),
});

export const CATEGORY_TREATMENTS = ['expense', 'income', 'transfer'] as const;

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  groupName: text('group_name').notNull(),
  treatment: text('treatment', { enum: CATEGORY_TREATMENTS }).notNull(),
  colorIndex: integer('color_index'),
  icon: text('icon').notNull(),
  isEssential: bool('is_essential').notNull().default(false),
  isGiving: bool('is_giving').notNull().default(false),
  isSystem: bool('is_system').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  archived: bool('archived').notNull().default(false),
});

export const transferMatches = sqliteTable('transfer_matches', {
  id: text('id').primaryKey(),
  method: text('method', { enum: ['auto', 'manual'] }).notNull(),
  note: text('note'),
  createdAt: text('created_at').notNull(),
});

/** One ChatGPT dashboard file. Its transactions are import batches that point back here. */
export const snapshotImports = sqliteTable('snapshot_imports', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  fileName: text('file_name').notNull(),
  snapshotDate: text('snapshot_date').$type<CalendarDate>().notNull(),
  accountCount: integer('account_count').notNull(),
  status: text('status', { enum: ['committed', 'undone'] }).notNull(),
  undoneAt: text('undone_at'),
  /** What the file said, so the next import can tell a new value from a repeated one. */
  seenJson: text('seen_json').notNull(),
  /** Everything the import replaced, for undo. */
  undoJson: text('undo_json').notNull(),
});

export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(),
  snapshotImportId: text('snapshot_import_id').references(() => snapshotImports.id),
  createdAt: text('created_at').notNull(),
  fileName: text('file_name').notNull(),
  format: text('format', { enum: ['csv', 'ofx', 'json'] }).notNull(),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id),
  rowCount: integer('row_count').notNull(),
  duplicateCount: integer('duplicate_count').notNull(),
  status: text('status', { enum: ['committed', 'undone'] }).notNull(),
  undoneAt: text('undone_at'),
  /** Dates this file accounts for, even where it has no rows. Null on imports made before these existed. */
  coversFrom: text('covers_from').$type<CalendarDate>(),
  coversThrough: text('covers_through').$type<CalendarDate>(),
});

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    providerTransactionId: text('provider_transaction_id'),
    pending: bool('pending').notNull().default(false),
    date: text('date').$type<CalendarDate>().notNull(),
    authorizedDate: text('authorized_date').$type<CalendarDate>(),
    /** + money into the account, − money out of it. */
    amountCents: integer('amount_cents').notNull(),
    merchantName: text('merchant_name').notNull(),
    description: text('description').notNull(),
    categoryId: text('category_id').references(() => categories.id),
    categorySource: text('category_source', { enum: ['provider', 'rule', 'user', 'system', 'import'] }),
    providerCategory: text('provider_category'),
    /** The category the last JSON file gave. Cleared when the user picks one, so a file never overrides them. */
    fileCategoryId: text('file_category_id'),
    parentId: text('parent_id'),
    isSplitParent: bool('is_split_parent').notNull().default(false),
    transferMatchId: text('transfer_match_id').references(() => transferMatches.id),
    irregular: bool('irregular').notNull().default(false),
    /** Who decided `irregular`. Only "user" survives the next sync; null and "auto" are recomputed. */
    irregularSource: text('irregular_source', { enum: ['auto', 'user'] }),
    /** Flagged before irregular_source existed: kept as the user's, but listed until they keep or clear it. */
    irregularReviewPending: bool('irregular_review_pending').notNull().default(false),
    notes: text('notes'),
    tagsJson: text('tags_json').notNull().default('[]'),
    importBatchId: text('import_batch_id').references(() => importBatches.id),
    dedupeHash: text('dedupe_hash'),
    reviewedAt: text('reviewed_at'),
    isDemo: bool('is_demo').notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('transactions_provider_id').on(t.providerTransactionId),
    uniqueIndex('transactions_dedupe').on(t.accountId, t.dedupeHash),
    index('transactions_date').on(t.date),
    index('transactions_account').on(t.accountId),
    index('transactions_parent').on(t.parentId),
  ],
);

/**
 * Two transactions the user said are not a transfer pair (they unmatched them). Automatic matching
 * never pairs them again; matching them by hand removes the row. Keyed by transactionIdentity, not
 * row id, so the choice survives undoing an import and importing the same file again. Stored with
 * first_key < second_key. No foreign keys: a rejection outlives the rows until they come back.
 */
export const rejectedTransferPairs = sqliteTable(
  'rejected_transfer_pairs',
  {
    firstKey: text('first_key').notNull(),
    secondKey: text('second_key').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.firstKey, t.secondKey] })],
);

export const merchantRules = sqliteTable('merchant_rules', {
  id: text('id').primaryKey(),
  matchType: text('match_type', { enum: ['contains', 'equals'] }).notNull(),
  pattern: text('pattern').notNull(),
  categoryId: text('category_id')
    .notNull()
    .references(() => categories.id),
  createdAt: text('created_at').notNull(),
});

export const budgets = sqliteTable(
  'budgets',
  {
    id: text('id').primaryKey(),
    month: text('month').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    amountCents: integer('amount_cents').notNull(),
    rollover: bool('rollover').notNull().default(false),
  },
  (t) => [uniqueIndex('budgets_month_category').on(t.month, t.categoryId)],
);

export const sinkingFunds = sqliteTable('sinking_funds', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  categoryId: text('category_id').references(() => categories.id),
  targetCents: integer('target_cents'),
  targetNote: text('target_note'),
  dueDate: text('due_date').$type<CalendarDate>(),
  cadenceMonths: integer('cadence_months'),
  startDate: text('start_date').$type<CalendarDate>().notNull(),
  linkedAccountId: text('linked_account_id').references(() => accounts.id),
  isDemo: bool('is_demo').notNull().default(false),
});

export const goals = sqliteTable('goals', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['emergency_reserve', 'debt_payoff', 'savings', 'sinking_fund'] }).notNull(),
  targetCents: integer('target_cents'),
  targetDate: text('target_date').$type<CalendarDate>(),
  linkedAccountIdsJson: text('linked_account_ids_json').notNull().default('[]'),
  linkedSinkingFundId: text('linked_sinking_fund_id').references(() => sinkingFunds.id),
  startDate: text('start_date').$type<CalendarDate>().notNull(),
  startCents: integer('start_cents'),
  notes: text('notes'),
  sortOrder: integer('sort_order').notNull().default(0),
  isDemo: bool('is_demo').notNull().default(false),
});

export const goalContributions = sqliteTable('goal_contributions', {
  id: text('id').primaryKey(),
  goalId: text('goal_id')
    .notNull()
    .references(() => goals.id),
  date: text('date').$type<CalendarDate>().notNull(),
  amountCents: integer('amount_cents').notNull(),
  note: text('note'),
});

export const recurringDecisions = sqliteTable('recurring_decisions', {
  merchantKey: text('merchant_key').primaryKey(),
  status: text('status', { enum: ['confirmed', 'dismissed'] }).notNull(),
  acknowledgedAmountCents: integer('acknowledged_amount_cents'),
  decidedAt: text('decided_at').notNull(),
});

export const savedViews = sqliteTable('saved_views', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  filtersJson: text('filters_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const holdings = sqliteTable('holdings', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id),
  symbol: text('symbol'),
  name: text('name').notNull(),
  securityType: text('security_type', {
    enum: ['equity', 'etf', 'mutual_fund', 'crypto', 'cash', 'fixed_income', 'other'],
  }).notNull(),
  quantity: text('quantity').notNull(),
  priceDollars: text('price_dollars'),
  priceAsOf: text('price_as_of').$type<CalendarDate>(),
  valueCents: integer('value_cents').notNull(),
  costBasisCents: integer('cost_basis_cents'),
  source: text('source', { enum: SOURCES }).notNull(),
  retrievedAt: text('retrieved_at').notNull(),
  isDemo: bool('is_demo').notNull().default(false),
});

export const importMappings = sqliteTable('import_mappings', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  configJson: text('config_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const reviews = sqliteTable('reviews', {
  id: text('id').primaryKey(),
  weekStart: text('week_start').$type<CalendarDate>().notNull(),
  weekEnd: text('week_end').$type<CalendarDate>().notNull(),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
  actionsJson: text('actions_json').notNull().default('[]'),
  balancesJson: text('balances_json').notNull().default('{}'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});
