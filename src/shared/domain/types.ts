/**
 * Plain domain records the server hands to the pure functions in shared/domain.
 * They mirror the database rows, but with branded money/date types.
 */
import type { CalendarDate } from '../dates/calendar';
import type { Cents } from '../money/cents';
import type { BasisPoints } from '../money/rates';
import type { AccountRole, AccountType, Confidence, Provenance, Side, Source, Treatment } from '../schemas/primitives';

export interface DomainAccount {
  id: string;
  institutionName: string;
  name: string;
  mask: string | null;
  type: AccountType;
  role: AccountRole;
  side: Side;
  isManual: boolean;
  includeInSafeToSpend: boolean;
  includeInEmergencyReserve: boolean;
  supersededByAccountId: string | null;
  retiredAt: string | null;
  linkPrompt: boolean;
}

export interface DomainBalance {
  accountId: string;
  /** Liabilities: positive = owed. Assets: positive = held. Null = unknown. */
  amount: Cents | null;
  unknownReason: string | null;
  provenance: Provenance;
}

export interface DomainCategory {
  id: string;
  name: string;
  groupName: string;
  treatment: Treatment;
  colorIndex: number | null;
  icon: string;
  isEssential: boolean;
  isGiving: boolean;
}

export interface DomainTransaction {
  id: string;
  accountId: string;
  providerTransactionId: string | null;
  pending: boolean;
  date: CalendarDate;
  /** + into the account, − out of it. */
  amount: Cents;
  merchantName: string;
  description: string;
  categoryId: string | null;
  parentId: string | null;
  isSplitParent: boolean;
  transferMatchId: string | null;
  irregular: boolean;
  reviewedAt: string | null;
}

export interface DomainTerm {
  id: string;
  accountId: string;
  key: string;
  rateBps: BasisPoints | null;
  amount: Cents | null;
  dateValue: CalendarDate | null;
  intValue: number | null;
  textValue: string | null;
  label: string | null;
  status: 'active' | 'superseded';
  provenance: Provenance;
}

export interface DomainPromo {
  id: string;
  accountId: string;
  kind: 'balance_transfer' | 'purchase';
  rateBps: BasisPoints;
  startedOn: CalendarDate | null;
  expiresOn: CalendarDate;
  originalAmount: Cents;
  fee: Cents;
  remaining: Cents | null;
  remainingAsOf: CalendarDate | null;
  remainingConfidence: Confidence | null;
  postPromoAprBps: BasisPoints | null;
  plannedMonthlyPayment: Cents | null;
}

export interface DomainHolding {
  id: string;
  accountId: string;
  symbol: string | null;
  name: string;
  securityType: 'equity' | 'etf' | 'mutual_fund' | 'crypto' | 'cash' | 'fixed_income' | 'other';
  quantity: string;
  priceDollars: string | null;
  priceAsOf: CalendarDate | null;
  value: Cents;
  costBasis: Cents | null;
  source: Source;
}

export interface Commitment {
  id: string;
  name: string;
  payee: string;
  amount: Cents;
  approximate: boolean;
  cadence: 'monthly' | 'semiannual' | 'annual' | 'biweekly';
  dayOfMonth: number | null;
  /** For semiannual/annual: the months (1-12) it falls in. */
  months: number[] | null;
  kind: 'bill' | 'transfer' | 'giving' | 'loan_payment' | 'subscription';
  categoryId: string | null;
  fromAccountId: string | null;
  toAccountId: string | null;
  /** How this commitment's transactions look, for "already paid this cycle" matching. */
  matchPattern: string | null;
  essential: boolean;
  nonNegotiable: boolean;
  /** Reserve monthly into a sinking fund instead of paying monthly (e.g. 6-month insurance). */
  sinkingFund: boolean;
}
