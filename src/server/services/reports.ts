/**
 * Cash Flow, Investments, Net Worth and Giving.
 */
import {
  addDays,
  addMonthsToKey,
  daysBetween,
  endOfMonth,
  monthKey,
  monthRange,
  parts,
  type MonthKey,
} from '@shared/dates/calendar';
import { buildSankey, monthlyCashFlow } from '@shared/domain/cashflow';
import { changeSince, computeNetWorth, isCounted, netWorthSeries, seriesGroupFor, type NetWorthMode } from '@shared/domain/networth';
import { sumFigures, unknownFigure } from '@shared/domain/provenance';
import { addCents, cents, maxCents, multiplyCents, negCents, ratioBasisPoints, subCents, sumCents, type Cents } from '@shared/money/cents';
import type { CashFlowResponse, GivingResponse, InvestmentAccountDto, InvestmentsResponse, NetWorthResponse } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { listSnapshots } from '../db/repo';
import { accountLabel, marginFor, type Ledger } from './ledger';
import { rateFigureForAccount } from './terms';

/* ───────────── Cash flow ───────────── */

export function debtPaymentsForMonth(ledger: Ledger, month: MonthKey): Cents {
  let total = cents(0);
  // Loan payments, counted once from the cash side.
  for (const row of ledger.classified) {
    if (monthKey(row.txn.date) !== month || row.txn.pending || row.txn.amount >= 0) continue;
    const account = ledger.accountsById.get(row.txn.accountId);
    if (account?.side === 'asset' && row.categoryId === 'loan-payment') total = addCents(total, negCents(row.txn.amount));
  }
  // Credit cards: only net paydown (payments beyond new charges) reduces debt.
  for (const account of ledger.accounts) {
    if (account.role !== 'credit_card' && account.role !== 'line_of_credit') continue;
    let payments = cents(0);
    let charges = cents(0);
    for (const row of ledger.classified) {
      if (row.txn.accountId !== account.id || monthKey(row.txn.date) !== month || row.txn.pending) continue;
      if (row.txn.amount > 0 && row.treatment === 'transfer') payments = addCents(payments, row.txn.amount);
      if (row.txn.amount < 0 && row.treatment !== 'transfer') charges = addCents(charges, negCents(row.txn.amount));
    }
    total = addCents(total, maxCents(cents(0), subCents(payments, charges)));
  }
  return total;
}

export function cashFlowResponse(ledger: Ledger, selected: MonthKey | null): CashFlowResponse {
  const current = monthKey(ledger.today);
  const months = monthRange(addMonthsToKey(current, -11), current);
  const flows = monthlyCashFlow(ledger.classified, ledger.categories, months);
  const selectedMonth = selected && months.includes(selected) ? selected : current;
  const flow = flows.find((f) => f.month === selectedMonth);
  const byGroup = { ...(flow?.byGroup ?? {}) };
  const giving = byGroup['Giving'] ?? cents(0);
  delete byGroup['Giving'];
  const debtPayments = debtPaymentsForMonth(ledger, selectedMonth);
  const sankey = buildSankey({
    regularIncome: flow ? subCents(flow.income, flow.irregularIncome) : cents(0),
    irregularIncome: flow?.irregularIncome ?? cents(0),
    spendingByGroup: byGroup,
    giving,
    debtPayments,
  });
  const groups = new Map<string, string[]>();
  for (const category of ledger.categories.values()) {
    if (category.treatment !== 'expense') continue;
    groups.set(category.groupName, [...(groups.get(category.groupName) ?? []), category.id]);
  }
  return {
    months: flows,
    selectedMonth,
    sankey,
    debtPayments,
    giving,
    groups: [...groups.entries()].map(([name, categoryIds]) => ({ name, categoryIds })),
  };
}

/* ───────────── Investments ───────────── */

export function investmentsResponse(ledger: Ledger): InvestmentsResponse {
  const investmentAccounts = ledger.accounts.filter((a) => isCounted(a) && (a.role === 'brokerage' || a.role === 'retirement' || a.role === 'crypto' || a.role === 'education'));
  const accounts: InvestmentAccountDto[] = investmentAccounts.map((account) => {
    const holdings = ledger.holdings.filter((h) => h.accountId === account.id);
    const balance = ledger.figures.get(account.id) ?? unknownFigure('No balance.');
    const holdingsTotal = sumCents(holdings.map((h) => h.value));
    const margin = marginFor(ledger, account.id);
    const negativeCash = negCents(margin);
    const grossHoldings = sumCents(holdings.filter((h) => !(h.securityType === 'cash' && h.value < 0)).map((h) => h.value));
    return {
      accountId: account.id,
      label: accountLabel(account),
      role: account.role,
      balance,
      holdings: holdings
        .sort((a, b) => (a.securityType === 'cash' ? 1 : b.securityType === 'cash' ? -1 : b.value > a.value ? 1 : -1))
        .map((h) => ({
          id: h.id,
          symbol: h.symbol,
          name: h.name,
          securityType: h.securityType,
          quantity: h.quantity,
          priceDollars: h.priceDollars,
          priceAsOf: h.priceAsOf,
          value: h.value,
          costBasis: h.costBasis,
          unrealized: h.costBasis === null || h.securityType === 'cash' ? null : subCents(h.value, h.costBasis),
        })),
      margin:
        margin > 0
          ? {
              grossHoldings,
              negativeCash,
              netEquity: addCents(grossHoldings, negativeCash),
              accountBalance: balance.cents,
              difference: balance.cents === null ? null : subCents(balance.cents, addCents(grossHoldings, negativeCash)),
              rate: rateFigureForAccount(ledger, account.id, ['margin_rate']),
            }
          : null,
      holdingsTotal,
      reconciles: holdings.length === 0 || balance.cents === null ? null : balance.cents === holdingsTotal,
    };
  });
  const bucketOf = (role: string): 'retirement' | 'taxable' | 'crypto' | null => (role === 'retirement' ? 'retirement' : role === 'brokerage' ? 'taxable' : role === 'crypto' ? 'crypto' : null);
  const buckets = (['retirement', 'taxable', 'crypto'] as const).map((bucket) => ({
    bucket,
    total: sumFigures(accounts.filter((a) => bucketOf(a.role) === bucket).map((a) => ({ figure: a.balance, label: a.label }))),
  }));
  return { accounts, allocation: buckets, total: sumFigures(accounts.map((a) => ({ figure: a.balance, label: a.label }))) };
}

/* ───────────── Net worth ───────────── */

export function netWorthResponse(db: Db, ledger: Ledger, mode: NetWorthMode): NetWorthResponse {
  const inputs = ledger.accounts.map((account) => ({ account, figure: ledger.figures.get(account.id) ?? unknownFigure('No balance.'), margin: marginFor(ledger, account.id) }));
  const result = computeNetWorth(inputs, mode);
  const snapshots = listSnapshots(db);
  const start = endOfMonth(addDays(ledger.today, -540));
  const dates = [];
  for (let m = monthKey(start); m < monthKey(ledger.today); m = addMonthsToKey(m, 1)) dates.push(endOfMonth(`${m}-01` as typeof ledger.today));
  dates.push(ledger.today);
  const series = netWorthSeries(ledger.accounts, snapshots, dates).filter((p) => snapshots.some((s) => s.date <= p.date));
  const rows = result.lines.map((line) => {
    const account = ledger.accountsById.get(line.accountId);
    const points = snapshots.filter((s) => s.accountId === line.accountId);
    const figure = ledger.figures.get(line.accountId);
    const current = line.isMarginLine ? null : (figure?.cents ?? null);
    // A change is only meaningful if the current value was recorded inside the window.
    const asOf = figure?.provenance?.asOf ?? ledger.today;
    const windowChange = (days: number) => (line.isMarginLine || daysBetween(asOf, ledger.today) >= days ? null : changeSince(points, ledger.today, days, current));
    return {
      accountId: line.accountId,
      label: line.label,
      side: line.side,
      group: line.isMarginLine ? 'margin' : account ? seriesGroupFor(account) : 'other_assets',
      figure: line.figure,
      change1m: windowChange(30),
      change3m: windowChange(91),
      change1y: windowChange(365),
      isMarginLine: line.isMarginLine,
    };
  });
  return {
    mode,
    assets: result.assets,
    liabilities: result.liabilities,
    net: result.net,
    series: series.map((p) => ({ ...p, groups: { ...p.groups } })),
    rows: rows.filter((r) => r.figure.status !== 'unknown'),
    unvalued: rows
      .filter((r) => r.figure.status === 'unknown')
      .map((r) => ({ accountId: r.accountId, label: r.label, side: r.side, reason: r.figure.explanation ?? 'Unknown value' })),
    excluded: ledger.accounts
      .filter((a) => !isCounted(a))
      .map((a) => ({
        accountId: a.id,
        label: accountLabel(a),
        reason: a.supersededByAccountId ? `Merged into ${accountLabel(ledger.accountsById.get(a.supersededByAccountId) ?? a)}` : 'Retired',
      })),
  };
}

/* ───────────── Giving ───────────── */

export function givingResponse(ledger: Ledger): GivingResponse {
  const config = ledger.household?.giving;
  const recipient = config?.recipient ?? 'Primary recipient';
  const commitment = config ? cents(config.monthlyCommitmentCents) : cents(0);
  const pattern = new RegExp(config?.matchPattern ?? '$^', 'iu');
  const givingRows = ledger.classified.filter((row) => row.treatment === 'expense' && row.categoryId !== null && ledger.categories.get(row.categoryId)?.isGiving === true);
  const current = monthKey(ledger.today);
  const months = monthRange(addMonthsToKey(current, -11), current).map((month) => {
    const inMonth = givingRows.filter((row) => monthKey(row.txn.date) === month);
    const primaryRows = inMonth.filter((row) => pattern.test(`${row.txn.merchantName} ${row.txn.description}`));
    return {
      month,
      committed: commitment,
      primary: sumCents(primaryRows.map((row) => row.spending)),
      other: sumCents(inMonth.filter((row) => !primaryRows.includes(row)).map((row) => row.spending)),
      gifts: inMonth.length,
    };
  });
  const year = parts(ledger.today).year;
  const ytdRows = givingRows.filter((row) => parts(row.txn.date).year === year);
  const ytd = sumCents(ytdRows.map((row) => row.spending));
  const netIncome = sumCents(ledger.classified.filter((row) => row.treatment === 'income' && parts(row.txn.date).year === year).map((row) => row.income));
  const thisMonth = months[months.length - 1];
  const thisMonthPrimary = thisMonth?.primary ?? cents(0);
  return {
    recipient,
    monthlyCommitment: commitment,
    months,
    yearToDate: ytd,
    yearToDateCommitted: multiplyCents(commitment, parts(ledger.today).month),
    percentOfNet: netIncome > 0 ? ratioBasisPoints(ytd, netIncome) : null,
    percentOfGross: null,
    grossIncomeKnown: false,
    netIncomeYtd: netIncome,
    recent: givingRows
      .slice(-12)
      .reverse()
      .map((row) => ({ id: row.txn.id, date: row.txn.date, payee: row.txn.merchantName, amount: row.spending, toPrimary: pattern.test(`${row.txn.merchantName} ${row.txn.description}`) })),
    thisMonthStatus: thisMonthPrimary >= commitment && commitment > 0 ? 'complete' : thisMonthPrimary > 0 ? 'partial' : 'not_yet',
  };
}
