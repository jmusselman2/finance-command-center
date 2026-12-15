import '@fontsource-variable/inter';
import './styles/index.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { TodayContext } from './components/money';
import { AppShell } from './components/shell';
import { PageSkeleton } from './components/states';
import { TooltipProvider } from './components/ui/tooltip';
import { useMeta } from './lib/api';
import { ThemeProvider } from './lib/theme';
import { ToastProvider } from './lib/toast';
import { OverviewPage } from './pages/overview';

const ReviewPage = lazy(() => import('./pages/review').then((m) => ({ default: m.ReviewPage })));
const TransactionsPage = lazy(() => import('./pages/transactions').then((m) => ({ default: m.TransactionsPage })));
const CashFlowPage = lazy(() => import('./pages/cash-flow').then((m) => ({ default: m.CashFlowPage })));
const BudgetsPage = lazy(() => import('./pages/budgets').then((m) => ({ default: m.BudgetsPage })));
const RecurringPage = lazy(() => import('./pages/recurring').then((m) => ({ default: m.RecurringPage })));
const DebtPage = lazy(() => import('./pages/debt').then((m) => ({ default: m.DebtPage })));
const InvestmentsPage = lazy(() => import('./pages/investments').then((m) => ({ default: m.InvestmentsPage })));
const NetWorthPage = lazy(() => import('./pages/net-worth').then((m) => ({ default: m.NetWorthPage })));
const GoalsPage = lazy(() => import('./pages/goals').then((m) => ({ default: m.GoalsPage })));
const GivingPage = lazy(() => import('./pages/giving').then((m) => ({ default: m.GivingPage })));
const AccountsPage = lazy(() => import('./pages/accounts').then((m) => ({ default: m.AccountsPage })));
const ImportPage = lazy(() => import('./pages/import').then((m) => ({ default: m.ImportPage })));
const SettingsPage = lazy(() => import('./pages/settings').then((m) => ({ default: m.SettingsPage })));
const NotFoundPage = lazy(() => import('./pages/not-found').then((m) => ({ default: m.NotFoundPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

/** Lets figure badges say when a balance is from, relative to the app's today. */
function TodayProvider({ children }: { children: ReactNode }) {
  const { data } = useMeta();
  return <TodayContext.Provider value={data?.today ?? null}>{children}</TodayContext.Provider>;
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={150}>
          <TodayProvider>
          <ToastProvider>
            <BrowserRouter>
              <AppShell>
                <Suspense fallback={<PageSkeleton kpis={0} panels={2} />}>
                  <Routes>
                    <Route path="/" element={<OverviewPage />} />
                    <Route path="/review" element={<ReviewPage />} />
                    <Route path="/transactions" element={<TransactionsPage />} />
                    <Route path="/cash-flow" element={<CashFlowPage />} />
                    <Route path="/budgets" element={<BudgetsPage />} />
                    <Route path="/recurring" element={<RecurringPage />} />
                    <Route path="/debt" element={<DebtPage />} />
                    <Route path="/investments" element={<InvestmentsPage />} />
                    <Route path="/net-worth" element={<NetWorthPage />} />
                    <Route path="/goals" element={<GoalsPage />} />
                    <Route path="/giving" element={<GivingPage />} />
                    <Route path="/accounts" element={<AccountsPage />} />
                    <Route path="/import" element={<ImportPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="*" element={<NotFoundPage />} />
                  </Routes>
                </Suspense>
              </AppShell>
            </BrowserRouter>
          </ToastProvider>
          </TodayProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
