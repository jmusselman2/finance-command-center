import type { Category } from '@shared/schemas/api';

/**
 * Default categories. colorIndex 0–11 are the 12 category hues; 12–13 are two neutrals
 * (Interest & fees, Other). Income and transfer categories are not charted as spending.
 */
export const DEFAULT_CATEGORIES: ReadonlyArray<Omit<Category, 'archived'>> = [
  { id: 'housing', name: 'Housing', groupName: 'Home & utilities', treatment: 'expense', colorIndex: 0, icon: 'home', isEssential: true, isGiving: false, isSystem: true },
  { id: 'utilities', name: 'Utilities', groupName: 'Home & utilities', treatment: 'expense', colorIndex: 1, icon: 'zap', isEssential: true, isGiving: false, isSystem: true },
  { id: 'groceries', name: 'Groceries', groupName: 'Food', treatment: 'expense', colorIndex: 2, icon: 'shopping-basket', isEssential: true, isGiving: false, isSystem: true },
  { id: 'dining', name: 'Dining', groupName: 'Food', treatment: 'expense', colorIndex: 3, icon: 'utensils', isEssential: false, isGiving: false, isSystem: true },
  { id: 'transportation', name: 'Transportation', groupName: 'Transportation', treatment: 'expense', colorIndex: 4, icon: 'car', isEssential: true, isGiving: false, isSystem: true },
  { id: 'insurance', name: 'Insurance', groupName: 'Insurance & health', treatment: 'expense', colorIndex: 5, icon: 'shield', isEssential: true, isGiving: false, isSystem: true },
  { id: 'subscriptions', name: 'Subscriptions', groupName: 'Subscriptions', treatment: 'expense', colorIndex: 6, icon: 'repeat', isEssential: false, isGiving: false, isSystem: true },
  { id: 'shopping', name: 'Shopping', groupName: 'Shopping & personal', treatment: 'expense', colorIndex: 7, icon: 'shopping-bag', isEssential: false, isGiving: false, isSystem: true },
  { id: 'health', name: 'Health', groupName: 'Insurance & health', treatment: 'expense', colorIndex: 8, icon: 'heart-pulse', isEssential: true, isGiving: false, isSystem: true },
  { id: 'giving', name: 'Giving', groupName: 'Giving', treatment: 'expense', colorIndex: 9, icon: 'hand-heart', isEssential: true, isGiving: true, isSystem: true },
  { id: 'education', name: 'Education', groupName: 'Education & travel', treatment: 'expense', colorIndex: 10, icon: 'graduation-cap', isEssential: false, isGiving: false, isSystem: true },
  { id: 'travel', name: 'Travel', groupName: 'Education & travel', treatment: 'expense', colorIndex: 11, icon: 'plane', isEssential: false, isGiving: false, isSystem: true },
  { id: 'interest-fees', name: 'Interest & fees', groupName: 'Debt costs', treatment: 'expense', colorIndex: 12, icon: 'percent', isEssential: false, isGiving: false, isSystem: true },
  { id: 'other', name: 'Other', groupName: 'Shopping & personal', treatment: 'expense', colorIndex: 13, icon: 'circle-dashed', isEssential: false, isGiving: false, isSystem: true },
  { id: 'paycheck', name: 'Paycheck', groupName: 'Income', treatment: 'income', colorIndex: null, icon: 'briefcase', isEssential: false, isGiving: false, isSystem: true },
  { id: 'interest-income', name: 'Interest income', groupName: 'Income', treatment: 'income', colorIndex: null, icon: 'piggy-bank', isEssential: false, isGiving: false, isSystem: true },
  { id: 'other-income', name: 'Other income', groupName: 'Income', treatment: 'income', colorIndex: null, icon: 'coins', isEssential: false, isGiving: false, isSystem: true },
  { id: 'transfer', name: 'Transfer', groupName: 'Transfers', treatment: 'transfer', colorIndex: null, icon: 'arrow-left-right', isEssential: false, isGiving: false, isSystem: true },
  { id: 'card-payment', name: 'Card payment', groupName: 'Transfers', treatment: 'transfer', colorIndex: null, icon: 'credit-card', isEssential: false, isGiving: false, isSystem: true },
  { id: 'loan-payment', name: 'Loan payment', groupName: 'Transfers', treatment: 'transfer', colorIndex: null, icon: 'landmark', isEssential: false, isGiving: false, isSystem: true },
];

export const TRANSFER_CATEGORY_IDS: ReadonlySet<string> = new Set(['transfer', 'card-payment', 'loan-payment']);
