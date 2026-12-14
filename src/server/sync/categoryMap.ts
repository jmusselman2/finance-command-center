/**
 * Provider category ("PRIMARY:DETAILED", Plaid personal finance categories) → our category id.
 * Unknown categories stay uncategorized so they surface in "Needs attention".
 */
import type { Cents } from '@shared/money/cents';

const DETAILED: Record<string, string> = {
  FOOD_AND_DRINK_GROCERIES: 'groceries',
  RENT_AND_UTILITIES_RENT: 'housing',
  INCOME_WAGES: 'paycheck',
  INCOME_INTEREST_EARNED: 'interest-income',
  INCOME_DIVIDENDS: 'other-income',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'card-payment',
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: 'giving',
  ENTERTAINMENT_TV_AND_MOVIES: 'subscriptions',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'subscriptions',
  GENERAL_SERVICES_INSURANCE: 'insurance',
  GENERAL_SERVICES_EDUCATION: 'education',
  BANK_FEES_INTEREST_CHARGE: 'interest-fees',
  TRANSPORTATION_GAS: 'transportation',
};

const PRIMARY: Record<string, string> = {
  FOOD_AND_DRINK: 'dining',
  RENT_AND_UTILITIES: 'utilities',
  TRANSFER_IN: 'transfer',
  TRANSFER_OUT: 'transfer',
  LOAN_PAYMENTS: 'loan-payment',
  BANK_FEES: 'interest-fees',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'shopping',
  MEDICAL: 'health',
  PERSONAL_CARE: 'health',
  TRANSPORTATION: 'transportation',
  TRAVEL: 'travel',
  ENTERTAINMENT: 'other',
  GENERAL_SERVICES: 'other',
};

export function categoryForProvider(providerCategory: string | null, amount: Cents): string | null {
  if (!providerCategory) return null;
  const [primary, detailed] = providerCategory.split(':');
  if (detailed && DETAILED[detailed]) return DETAILED[detailed];
  if (primary === 'INCOME') return amount > 0 ? 'other-income' : null;
  return primary ? (PRIMARY[primary] ?? null) : null;
}
