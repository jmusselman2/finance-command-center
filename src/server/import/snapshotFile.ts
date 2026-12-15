/**
 * The ChatGPT "Personal Finance HQ" dashboard export (schemaVersion 1): what we read from it and how
 * its words map to this app's. Nothing here touches the database.
 */
import { z } from 'zod';
import { parts, type CalendarDate } from '@shared/dates/calendar';
import { dollarsToCents, percentToBasisPoints } from '@shared/finance/rounding';
import { zCalendarDate } from '@shared/schemas/primitives';

/** A RangeError, so the API reports the message instead of a server error. */
export class SnapshotFileError extends RangeError {}

const zNumberOrNull = z.number().nullish().transform((v) => v ?? null);
const zDateOrNull = zCalendarDate.nullish().transform((v) => v ?? null);
const zTextOrNull = z.string().nullish().transform((v) => v ?? null);

const zFileAccount = z.object({
  stableId: z.string(),
  institution: z.string(),
  accountName: z.string(),
  maskedIdentifier: zTextOrNull,
  category: z.string(),
  balance: zNumberOrNull,
  balanceAsOf: zDateOrNull,
  /** "Connected" = retrieved from the bank. Anything else is a figure ChatGPT carries from export to export. */
  basis: zTextOrNull,
  available: zNumberOrNull,
  apr: zNumberOrNull,
  interestRate: zNumberOrNull,
  creditLimit: zNumberOrNull,
  dueDate: zDateOrNull,
  lastStatementBalance: zNumberOrNull,
  lastStatementDate: zDateOrNull,
  active: z.boolean().default(true),
  includeInNetWorth: z.boolean().default(true),
});

const zFileTransaction = z.object({
  id: z.string().min(1),
  accountId: z.string(),
  date: zCalendarDate,
  description: z.string(),
  /** Positive = money out (the opposite of this app). */
  amount: z.number(),
  pending: z.boolean(),
  category: zTextOrNull,
  detail: zTextOrNull,
  classification: z.string(),
  classificationBasis: zTextOrNull,
});

const zFileHolding = z.object({
  accountId: z.string(),
  name: z.string(),
  ticker: zTextOrNull,
  type: z.string(),
  quantity: z.number(),
  value: z.number(),
  price: zNumberOrNull,
  asOf: zDateOrNull,
});

const zSnapshotFile = z.object({
  schemaVersion: z.literal(1),
  snapshotDate: zCalendarDate,
  currency: z.literal('USD').default('USD'),
  accounts: z.array(zFileAccount).min(1),
  historicalSnapshots: z.array(z.object({ snapshotDate: zCalendarDate, accounts: z.array(zFileAccount) })).default([]),
  transactions: z.array(zFileTransaction),
  investmentHoldings: z.array(zFileHolding).default([]),
  dataCoverage: z
    .object({ startDate: zDateOrNull, endDate: zDateOrNull, transactionAccountIds: z.array(z.string()).default([]) })
    .nullish()
    .transform((v) => v ?? null),
});

export type SnapshotFile = z.infer<typeof zSnapshotFile>;
export type FileAccount = z.infer<typeof zFileAccount>;
export type FileTransaction = z.infer<typeof zFileTransaction>;
export type FileHolding = z.infer<typeof zFileHolding>;

export function parseSnapshotFile(text: string): SnapshotFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    throw new SnapshotFileError('This file isn’t valid JSON.');
  }
  const result = zSnapshotFile.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`);
    throw new SnapshotFileError(`This doesn’t look like a ChatGPT dashboard export. ${problems.join('; ')}`);
  }
  const file = result.data;
  const known = new Set<string>();
  for (const { stableId } of file.accounts) {
    if (known.has(stableId)) throw new SnapshotFileError(`The file lists the account ${stableId} more than once.`);
    known.add(stableId);
  }
  const orphan = [...file.transactions, ...file.investmentHoldings].find((row) => !known.has(row.accountId));
  if (orphan) throw new SnapshotFileError(`The file has activity for ${orphan.accountId}, which isn’t in its list of accounts.`);
  return file;
}

const DEBT_CATEGORIES: ReadonlySet<string> = new Set(['credit_card', 'auto_loan', 'personal_loan', 'other_debt']);
const LOAN_CATEGORIES: ReadonlySet<string> = new Set(['auto_loan', 'personal_loan']);

export const isDebt = (account: Pick<FileAccount, 'category'>): boolean => DEBT_CATEGORIES.has(account.category);
export const isLoan = (account: Pick<FileAccount, 'category'>): boolean => LOAN_CATEGORIES.has(account.category);

const CATEGORY_BY_DETAIL: Record<string, string> = {
  financial_insurance: 'insurance',
  gifts_donations_donations: 'giving',
  gifts_donations_gifts: 'other',
  entertainment_music_audio: 'subscriptions',
  services_digital_other_services: 'subscriptions',
  income_interest_earned: 'interest-income',
};

const CATEGORY_BY_NAME: Record<string, string> = {
  Maintenance: 'housing',
  housing: 'housing',
  bills_utilities: 'utilities',
  groceries: 'groceries',
  dining_drinks: 'dining',
  alcohol: 'dining',
  transportation: 'transportation',
  health_wellness: 'health',
  education: 'education',
  'Learning and development': 'education',
  shopping: 'shopping',
  subscription: 'subscriptions',
  entertainment: 'other',
};

/** Its classification decides transfer / income / expense; its category refines expenses. Null = it isn't sure. */
export function fileCategory(txn: Pick<FileTransaction, 'classification' | 'category' | 'detail'>, accountIsLoan: boolean): string | null {
  const byDetail = CATEGORY_BY_DETAIL[txn.detail ?? ''];
  switch (txn.classification) {
    case 'transfer':
      return 'transfer';
    case 'card_payment':
      return 'card-payment';
    case 'debt_service':
      return 'loan-payment';
    case 'debt_credit':
      return accountIsLoan ? 'loan-payment' : 'card-payment';
    case 'income':
      return byDetail ?? 'paycheck';
    case 'spending':
      return byDetail ?? CATEGORY_BY_NAME[txn.category ?? ''] ?? null;
    default:
      return null;
  }
}

export interface FileTerm {
  key: 'purchase_apr' | 'apr' | 'interest_rate' | 'credit_limit' | 'due_day' | 'last_statement_balance' | 'last_statement_date';
  rateBps: number | null;
  amountCents: number | null;
  dateValue: CalendarDate | null;
  intValue: number | null;
}

export function fileTerms(account: FileAccount): FileTerm[] {
  const none = { rateBps: null, amountCents: null, dateValue: null, intValue: null };
  const terms: FileTerm[] = [];
  if (account.apr !== null) terms.push({ ...none, key: account.category === 'credit_card' ? 'purchase_apr' : 'apr', rateBps: percentToBasisPoints(account.apr) });
  if (account.interestRate !== null) terms.push({ ...none, key: 'interest_rate', rateBps: percentToBasisPoints(account.interestRate) });
  if (account.creditLimit !== null) terms.push({ ...none, key: 'credit_limit', amountCents: dollarsToCents(account.creditLimit) });
  if (account.dueDate !== null) terms.push({ ...none, key: 'due_day', intValue: parts(account.dueDate).day });
  if (account.lastStatementBalance !== null) terms.push({ ...none, key: 'last_statement_balance', amountCents: dollarsToCents(account.lastStatementBalance) });
  if (account.lastStatementDate !== null) terms.push({ ...none, key: 'last_statement_date', dateValue: account.lastStatementDate });
  return terms;
}

type SecurityType = 'equity' | 'etf' | 'mutual_fund' | 'crypto' | 'cash' | 'other';
const SECURITY_TYPES: Record<string, SecurityType> = { equity: 'equity', etf: 'etf', 'mutual fund': 'mutual_fund', cryptocurrency: 'crypto', cash: 'cash' };

export const securityType = (type: string): SecurityType => SECURITY_TYPES[type] ?? 'other';
