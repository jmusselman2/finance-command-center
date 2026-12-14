import {
  ArrowLeftRight,
  CalendarCheck,
  ChartNoAxesCombined,
  CreditCard,
  HandHeart,
  LayoutDashboard,
  Link2,
  PiggyBank,
  Receipt,
  Repeat,
  Scale,
  Settings,
  Target,
  Upload,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  keywords: string;
}

export const NAV_GROUPS: ReadonlyArray<{ label: string; items: readonly NavItem[] }> = [
  {
    label: 'Today',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, keywords: 'home dashboard kpi attention' },
      { to: '/review', label: 'Weekly Review', icon: CalendarCheck, keywords: 'week report markdown' },
    ],
  },
  {
    label: 'Money',
    items: [
      { to: '/transactions', label: 'Transactions', icon: Receipt, keywords: 'spending search categorize' },
      { to: '/cash-flow', label: 'Cash Flow', icon: ArrowLeftRight, keywords: 'income sankey months' },
      { to: '/budgets', label: 'Budgets', icon: PiggyBank, keywords: 'categories sinking funds' },
      { to: '/recurring', label: 'Recurring', icon: Repeat, keywords: 'subscriptions bills' },
    ],
  },
  {
    label: 'Debt & Worth',
    items: [
      { to: '/debt', label: 'Debt', icon: CreditCard, keywords: 'loans promo payoff avalanche snowball' },
      { to: '/investments', label: 'Investments', icon: ChartNoAxesCombined, keywords: 'holdings margin brokerage' },
      { to: '/net-worth', label: 'Net Worth', icon: Scale, keywords: 'assets liabilities' },
    ],
  },
  {
    label: 'Plans',
    items: [
      { to: '/goals', label: 'Goals', icon: Target, keywords: 'emergency reserve savings' },
      { to: '/giving', label: 'Giving', icon: HandHeart, keywords: 'church tithe donations' },
    ],
  },
  {
    label: 'Data',
    items: [
      { to: '/accounts', label: 'Accounts & Sync', icon: Link2, keywords: 'plaid link manual balances' },
      { to: '/import', label: 'Import', icon: Upload, keywords: 'csv ofx qfx file' },
      { to: '/settings', label: 'Settings', icon: Settings, keywords: 'theme rules categories backup export' },
    ],
  },
];

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
