/**
 * Demo data: synthetic and deterministic (fixed RNG seed), 18 months ending "today", shaped
 * like the household (split paycheck, rent, two installment loans, a promo card that also
 * carries purchases, an everyday card paid in full, margin brokerage, 401(k), split giving
 * gifts, on/off subscriptions). Uses ONLY the example config: fake names, last 4s, amounts.
 *
 * Edge cases included: a refund, a split transaction, a one-to-many loan payment match,
 * pending card transactions, a stale manual account, an unknown balance, a rate conflict,
 * an unusual large purchase, uncategorized transactions, a price increase, a new subscription.
 */
import {
  addDays,
  addMonths,
  dateInMonth,
  dayOfWeek,
  daysInMonth,
  endOfMonth,
  monthKey,
  parts,
  startOfMonth,
  type CalendarDate,
} from '@shared/dates/calendar';
import { monthlyInterest, scaleCents } from '@shared/finance/rounding';
import { addCents, cents, negCents, subCents, sumCents, type Cents } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';
import type { HouseholdConfig } from '@shared/schemas/household';
import type { Db } from '../db/client';
import { setSetting, writeBalance } from '../db/repo';
import * as t from '../db/schema';
import { applyHousehold, readHouseholdFile, storeHousehold } from '../services/household';

export const DEMO_SEED = 0x5eed_2026;

/** mulberry32: small, fast, deterministic PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

interface DraftTxn {
  key: string;
  accountKey: string;
  date: CalendarDate;
  amount: Cents;
  merchant: string;
  description: string;
  categoryId: string | null;
  pending?: boolean;
  splitOf?: string;
  isSplitParent?: boolean;
  reviewed?: boolean;
}

/** Shift the example config's dates so the demo always looks current. */
export function demoConfigFor(base: HouseholdConfig, today: CalendarDate): HouseholdConfig {
  const config = structuredClone(base);
  const { year } = parts(today);
  const promoExpiry = dateInMonth(parts(addMonths(today, 10)).year, parts(addMonths(today, 10)).month, 6);
  const promoStart = dateInMonth(parts(addMonths(today, -3)).year, parts(addMonths(today, -3)).month, 8);
  const loanStart = dateInMonth(parts(addMonths(today, -5)).year, parts(addMonths(today, -5)).month, 29);
  const tuitionDue = addDays(today, 29);
  const tripDue = addDays(addMonths(today, 5), 6);
  const homeDate = endOfMonth(addMonths(today, 6));
  for (const debt of config.debts) {
    if (debt.promo) {
      debt.promo.expiresOn = promoExpiry;
      debt.promo.startedOn = promoStart;
      // The demo card was opened for this transfer, so months before it aren't missing card data.
      debt.terms.push({ key: 'origination_date', date: promoStart, source: 'manual', confidence: 'user_confirmed', label: 'Card opened' });
    }
    for (const term of debt.terms) {
      if (term.key === 'origination_date' && !debt.promo) term.date = loanStart;
      if (term.key === 'maturity_date' && term.date) term.date = addDays(addMonths(loanStart, 24), 7);
    }
  }
  for (const fund of config.sinkingFunds) {
    if (fund.key === 'insurance') {
      const next = nextSemiannual(today, [3, 9], 20);
      fund.dueDate = next;
      fund.startDate = addMonths(next, -6);
    }
    if (fund.key === 'tuition') {
      fund.dueDate = tuitionDue;
      fund.startDate = addMonths(today, -4);
    }
    if (fund.key === 'trip') {
      fund.dueDate = tripDue;
      fund.startDate = addMonths(today, -2);
    }
  }
  for (const goal of config.goals) {
    if (goal.key === 'clear-promo') goal.targetDate = promoExpiry;
    if (goal.key === 'tuition') goal.targetDate = tuitionDue;
    if (goal.key === 'trip') goal.targetDate = tripDue;
    if (goal.key === 'home') goal.targetDate = homeDate;
  }
  for (const irregular of config.income.irregular) irregular.year = year;
  for (const institution of config.institutions) {
    for (const account of institution.accounts) {
      if (account.key === '401k') account.manualBalanceAsOf = addDays(today, -61);
      if (account.key === 'cedar-card' || account.key === 'harbor-card') account.manualBalanceAsOf = addDays(today, -23);
      if (account.key === 'auto-loan') account.manualBalanceAsOf = addDays(today, -12);
    }
  }
  return config;
}

function nextSemiannual(today: CalendarDate, months: readonly number[], day: number): CalendarDate {
  for (let i = 0; i < 13; i += 1) {
    const candidate = addMonths(startOfMonth(today), i);
    const p = parts(candidate);
    const date = dateInMonth(p.year, p.month, day);
    if (months.includes(p.month) && date > today) return date;
  }
  return addMonths(today, 6);
}

export function seedDemo(db: Db, options: { today: CalendarDate; nowIso: string; rootDir: string }): void {
  const { today, nowIso } = options;
  const { config: example } = readHouseholdFile(options.rootDir, 'example');
  const config = demoConfigFor(example, today);
  storeHousehold(db, config, 'example');
  setSetting(db, 'demoData', true);
  const ids = applyHousehold(db, config, { isDemo: true, today, nowIso, createLinkedAccounts: true });
  const rng = mulberry32(DEMO_SEED);
  const between = (min: number, max: number): Cents => cents(min + Math.floor(rng() * (max - min + 1)));
  const chance = (p: number): boolean => rng() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;

  const start = startOfMonth(addMonths(today, -17));
  const drafts: DraftTxn[] = [];
  let counter = 0;
  const push = (d: Omit<DraftTxn, 'key'>): string => {
    counter += 1;
    const key = `demo-txn-${counter.toString().padStart(5, '0')}`;
    drafts.push({ key, ...d });
    return key;
  };

  // Paydays: Fridays every 14 days, ending 9 days before a Sunday "today".
  let lastFriday = today;
  while (dayOfWeek(lastFriday) !== 5) lastFriday = addDays(lastFriday, -1);
  const lastPayday = addDays(today, 0) > addDays(lastFriday, 2) ? lastFriday : addDays(lastFriday, -7);
  const paydays: CalendarDate[] = [];
  for (let d = lastPayday; d >= start; d = addDays(d, -14)) paydays.push(d);

  const promoStart = config.debts.find((x) => x.promo)?.promo?.startedOn ?? addMonths(today, -3);
  const loanStart = config.debts.filter((x) => !x.promo).flatMap((x) => x.terms).find((x) => x.key === 'origination_date')?.date ?? addMonths(today, -5);
  const tunewaveIncrease = addMonths(today, -3);
  const meetCloudStart = addMonths(today, -2);
  const onOffModelWorks = [1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
  const onOffAnime = [0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1];
  const quillGoldDates = [addMonths(today, -5), addMonths(today, -17)].map((d) => dateInMonth(parts(d).year, parts(d).month, 2));
  const dailyBriefDates = [addMonths(today, -2), addMonths(today, -14)].map((d) => dateInMonth(parts(d).year, parts(d).month, 27));
  const unusualDate = addDays(today, -8);
  const refundPurchaseDate = addDays(today, -40);
  const splitDate = addDays(today, -26);
  const oneToManyMonth = monthKey(addMonths(today, -1));

  let loanBalance = cents(845000);
  const cardChargesByMonth = new Map<string, Cents>();
  let monthIndex = 0;
  let previousMonth = monthKey(start);

  for (let date = start; date <= today; date = addDays(date, 1)) {
    const { year, month, day } = parts(date);
    const mk = monthKey(date);
    if (mk !== previousMonth) {
      monthIndex += 1;
      previousMonth = mk;
    }
    const lastDay = daysInMonth(year, month);

    // Income
    if (paydays.includes(date)) {
      push({ accountKey: 'main-savings', date, amount: cents(180000), merchant: 'Bluestem Analytics', description: 'BLUESTEM ANALYTICS DIR DEP PAYROLL', categoryId: 'paycheck' });
      push({ accountKey: 'main-checking', date, amount: cents(67432), merchant: 'Bluestem Analytics', description: 'BLUESTEM ANALYTICS DIR DEP PAYROLL', categoryId: 'paycheck' });
    }
    if (month === 12 && day === 11) {
      push({ accountKey: 'main-checking', date, amount: cents(361520), merchant: 'Bluestem Analytics', description: 'BLUESTEM ANALYTICS DIR DEP ANNUAL', categoryId: 'paycheck' });
    }
    if (day === lastDay && date < today) {
      push({ accountKey: 'main-savings', date, amount: between(650, 1450), merchant: 'Meridian Online', description: 'INTEREST PAID', categoryId: 'interest-income' });
    }

    // Savings-funded bills and transfers
    if (day === 3) push({ accountKey: 'main-savings', date, amount: cents(-165000), merchant: 'Oakridge Residential', description: 'OAKRIDGE RESIDENTIAL RENT ACH', categoryId: 'housing' });
    if (day === 5 && date > loanStart) {
      const interest = monthlyInterest(loanBalance, basisPoints(949));
      push({ accountKey: 'personal-loan', date, amount: negCents(interest), merchant: 'Meridian Online', description: 'INTEREST CHARGED', categoryId: 'interest-fees' });
      if (mk === oneToManyMonth) {
        push({ accountKey: 'main-savings', date, amount: cents(-39000), merchant: 'Meridian Online', description: 'MERIDIAN LOAN PMT', categoryId: 'loan-payment' });
        push({ accountKey: 'personal-loan', date, amount: cents(38814), merchant: 'Meridian Online', description: 'PAYMENT RECEIVED', categoryId: 'loan-payment' });
        push({ accountKey: 'personal-loan', date, amount: cents(186), merchant: 'Meridian Online', description: 'ADDITIONAL PRINCIPAL PAYMENT', categoryId: 'loan-payment' });
        loanBalance = subCents(addCents(loanBalance, interest), cents(39000));
      } else {
        push({ accountKey: 'main-savings', date, amount: cents(-38814), merchant: 'Meridian Online', description: 'MERIDIAN LOAN PMT', categoryId: 'loan-payment' });
        push({ accountKey: 'personal-loan', date, amount: cents(38814), merchant: 'Meridian Online', description: 'PAYMENT RECEIVED', categoryId: 'loan-payment' });
        loanBalance = subCents(addCents(loanBalance, interest), cents(38814));
      }
    }
    if (day === 15) push({ accountKey: 'main-savings', date, amount: cents(-52000), merchant: 'Northline Auto Finance', description: 'NORTHLINE AUTO PMT', categoryId: 'loan-payment' });
    if (day === 16) {
      push({ accountKey: 'main-savings', date, amount: cents(-50000), merchant: 'Transfer to checking', description: 'ONLINE TRANSFER TO CHECKING 4821', categoryId: 'transfer' });
      push({ accountKey: 'main-checking', date, amount: cents(50000), merchant: 'Transfer from savings', description: 'ONLINE TRANSFER FROM SAVINGS 7402', categoryId: 'transfer' });
    }
    if (day === 20) {
      push({ accountKey: 'main-savings', date, amount: cents(-20000), merchant: 'Transfer to emergency fund', description: 'ONLINE TRANSFER TO 9081', categoryId: 'transfer' });
      push({ accountKey: 'emergency-fund', date, amount: cents(20000), merchant: 'Transfer from savings', description: 'ONLINE TRANSFER FROM 7402', categoryId: 'transfer' });
    }

    // Checking-funded giving, bills, card payments
    if (day === 1) {
      push({ accountKey: 'main-checking', date, amount: cents(-12500), merchant: 'Grace Fellowship', description: 'GRACE FELLOWSHIP ONLINE GIVING', categoryId: 'giving' });
      push({ accountKey: 'main-checking', date, amount: cents(-17500), merchant: 'Grace Fellowship', description: 'GRACE FELLOWSHIP ONLINE GIVING', categoryId: 'giving' });
    }
    if (day === 2) push({ accountKey: 'main-checking', date, amount: cents(-10000), merchant: 'Grace Fellowship', description: 'GRACE FELLOWSHIP ONLINE GIVING', categoryId: 'giving' });
    if (day === 24 && monthIndex % 4 === 1) push({ accountKey: 'main-checking', date, amount: cents(-2500), merchant: 'Hope Pantry', description: 'HOPE PANTRY DONATION', categoryId: 'giving' });
    if (day === 12) push({ accountKey: 'main-checking', date, amount: cents(-5500), merchant: 'Beam Fiber', description: 'BEAM FIBER INTERNET', categoryId: 'utilities' });
    if (day === 18) {
      const summer = month >= 6 && month <= 8;
      const winter = month === 12 || month <= 2;
      const amount = summer ? between(9000, 11000) : winter ? between(8500, 10500) : between(5800, 7500);
      push({ accountKey: 'main-checking', date, amount: negCents(amount), merchant: 'Prairie Power', description: 'PRAIRIE POWER & LIGHT', categoryId: 'utilities' });
    }
    if (day === 20 && (month === 3 || month === 9)) push({ accountKey: 'main-checking', date, amount: cents(-49800), merchant: 'Steadfast Insurance', description: 'STEADFAST INSURANCE AUTO', categoryId: 'insurance' });
    if (day === 25) push({ accountKey: 'main-savings', date, amount: cents(-30000), merchant: 'Meridian Invest', description: 'TRANSFER TO BROKERAGE 2290', categoryId: 'transfer' });
    if (day === 22) {
      const previous = monthKey(addMonths(date, -1));
      const due = cardChargesByMonth.get(previous);
      if (due !== undefined && due > 0) {
        push({ accountKey: 'main-checking', date, amount: negCents(due), merchant: 'Quill Card', description: 'QUILL CARD PAYMENT', categoryId: 'card-payment' });
        push({ accountKey: 'everyday-card', date, amount: due, merchant: 'Payment — thank you', description: 'PAYMENT - THANK YOU', categoryId: 'card-payment' });
      }
    }
    if (day === 3 && date > promoStart) {
      push({ accountKey: 'main-checking', date, amount: cents(-75000), merchant: 'Arcadia Card', description: 'ARCADIA CARD PAYMENT', categoryId: 'card-payment' });
      push({ accountKey: 'promo-card', date, amount: cents(75000), merchant: 'Payment received', description: 'PAYMENT RECEIVED', categoryId: 'card-payment' });
    }
    if (date === promoStart) {
      push({ accountKey: 'promo-card', date, amount: cents(-750000), merchant: 'Balance transfer', description: 'BALANCE TRANSFER', categoryId: 'transfer' });
      push({ accountKey: 'promo-card', date, amount: cents(-30000), merchant: 'Balance transfer fee', description: 'BALANCE TRANSFER FEE', categoryId: 'interest-fees' });
    }

    // Everyday card spending (paid in full monthly)
    const card = (merchant: string, amount: Cents, categoryId: string | null, extra: Partial<DraftTxn> = {}): void => {
      push({ accountKey: 'everyday-card', date, amount: negCents(amount), merchant, description: merchant.toUpperCase(), categoryId, ...extra });
      if (!extra.pending) cardChargesByMonth.set(mk, addCents(cardChargesByMonth.get(mk) ?? cents(0), amount));
    };
    if (date < today) {
      if (chance(0.22)) card(pick(['Harvest Market', 'Greenleaf Grocery']), between(4500, 14500), 'groceries');
      if (chance(0.3)) card(pick(['Corner Bistro', 'Noodle House', 'Morning Roast Cafe', 'Taco Truck Co']), between(900, 4800), 'dining');
      if (dayOfWeek(date) === 6) card('Prairie Fuel', between(3500, 5500), 'transportation');
      if (chance(0.06)) card(pick(['Brightline Electronics', 'Homegoods Depot', 'Outfitters Co']), between(2000, 7000), 'shopping');
      if (day === 9 && chance(0.6)) card('City Pharmacy', between(1000, 3500), 'health');
      if (day === 7) card('ChatAssist', cents(2000), 'subscriptions');
      if (day === 14) card('Tunewave', date >= tunewaveIncrease ? cents(1199) : cents(1099), 'subscriptions');
      if (day === 9 && onOffModelWorks[monthIndex] === 1) card('ModelWorks', cents(2000), 'subscriptions');
      if (day === 21 && onOffAnime[monthIndex] === 1) card('AnimeStream', cents(799), 'subscriptions');
      if (day === 11 && date >= meetCloudStart) card('MeetCloud', cents(1599), 'subscriptions');
      if (quillGoldDates.includes(date)) card('Quill Gold', cents(5000), 'subscriptions');
      if (dailyBriefDates.includes(date)) card('Daily Brief', cents(9900), 'subscriptions');
      if (date === unusualDate) card('Brightline Electronics', cents(124900), 'shopping');
      if (date === refundPurchaseDate) card('Outfitters Co', cents(12999), 'shopping');
      if (date === addDays(refundPurchaseDate, 7)) {
        push({ accountKey: 'everyday-card', date, amount: cents(4500), merchant: 'Outfitters Co', description: 'OUTFITTERS CO RETURN', categoryId: 'shopping' });
        cardChargesByMonth.set(mk, subCents(cardChargesByMonth.get(mk) ?? cents(0), cents(4500)));
      }
      // Promo card: new purchases on top of the balance transfer
      if (date > promoStart && chance(0.18)) {
        const [merchant, categoryId] = pick([['Corner Bistro', 'dining'], ['Homegoods Depot', 'shopping'], ['Noodle House', 'dining']] as const);
        push({ accountKey: 'promo-card', date, amount: negCents(between(1500, 6000)), merchant, description: merchant.toUpperCase(), categoryId });
      }
    }
    if (date === splitDate) {
      const parent = push({ accountKey: 'main-checking', date, amount: cents(-18640), merchant: 'Warehouse Club', description: 'WAREHOUSE CLUB #0412', categoryId: null, isSplitParent: true });
      push({ accountKey: 'main-checking', date, amount: cents(-11215), merchant: 'Warehouse Club', description: 'Groceries portion', categoryId: 'groceries', splitOf: parent });
      push({ accountKey: 'main-checking', date, amount: cents(-7425), merchant: 'Warehouse Club', description: 'Household goods portion', categoryId: 'shopping', splitOf: parent });
    }
    if (day === 10 && monthIndex % 3 === 0) {
      push({ accountKey: 'peer-wallet', date, amount: cents(2500), merchant: 'PeerPay from Alex M.', description: 'PEERPAY FROM ALEX M', categoryId: 'other-income' });
    }
  }

  // Recent uncategorized + pending rows
  push({ accountKey: 'peer-wallet', date: addDays(today, -4), amount: cents(2500), merchant: 'PeerPay from Sam K.', description: 'PEERPAY FROM SAM K', categoryId: null });
  push({ accountKey: 'everyday-card', date: addDays(today, -3), amount: cents(-1850), merchant: 'SQ *Farmstand', description: 'SQ *FARMSTAND', categoryId: null });
  push({ accountKey: 'everyday-card', date: addDays(today, -6), amount: cents(-3299), merchant: 'PayPal *GearHub', description: 'PAYPAL *GEARHUB', categoryId: null });
  push({ accountKey: 'everyday-card', date: today, amount: cents(-645), merchant: 'Morning Roast Cafe', description: 'MORNING ROAST CAFE', categoryId: 'dining', pending: true });
  push({ accountKey: 'everyday-card', date: addDays(today, -1), amount: cents(-4210), merchant: 'Prairie Fuel', description: 'PRAIRIE FUEL', categoryId: 'transportation', pending: true });
  for (const [offset, amount] of [[-3, 1850], [-6, 3299]] as const) {
    const month = monthKey(addDays(today, offset));
    cardChargesByMonth.set(month, addCents(cardChargesByMonth.get(month) ?? cents(0), cents(amount)));
  }

  insertDrafts(db, drafts, ids, nowIso, today);
  writeDemoBalances(db, drafts, ids, { today, nowIso, start, loanStart, promoStart, cardChargesByMonth });
  writeDemoHoldings(db, ids, { today, nowIso, start, rng });
  writeDemoBudgets(db, today);
  writeDemoDecisions(db, nowIso);
}

function insertDrafts(db: Db, drafts: readonly DraftTxn[], ids: Map<string, string>, nowIso: string, today: CalendarDate): void {
  const accountId = (key: string): string => {
    const id = ids.get(key);
    if (!id) throw new Error(`Demo account ${key} missing`);
    return id;
  };
  for (const d of drafts) {
    const sourceCategory = d.categoryId === null ? null : d.categoryId;
    db.insert(t.transactions)
      .values({
        id: d.key,
        accountId: accountId(d.accountKey),
        providerTransactionId: d.splitOf ? null : `demo-${d.key}`,
        pending: d.pending ?? false,
        date: d.date,
        amountCents: d.amount,
        merchantName: d.merchant,
        description: d.description,
        categoryId: sourceCategory,
        categorySource: sourceCategory === null ? null : d.splitOf ? 'user' : 'provider',
        parentId: d.splitOf ?? null,
        isSplitParent: d.isSplitParent ?? false,
        reviewedAt: d.date < addDays(today, -30) ? nowIso : null,
        isDemo: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  }
}

function writeDemoBalances(
  db: Db,
  drafts: readonly DraftTxn[],
  ids: Map<string, string>,
  ctx: { today: CalendarDate; nowIso: string; start: CalendarDate; loanStart: CalendarDate; promoStart: CalendarDate; cardChargesByMonth: Map<string, Cents> },
): void {
  const opening: Record<string, Cents> = {
    'main-checking': cents(280000),
    'main-savings': cents(80000),
    'second-checking': cents(54210),
    'emergency-fund': cents(200000),
    'peer-wallet': cents(3500),
    'everyday-card': cents(0),
    'promo-card': cents(0),
    'personal-loan': cents(845000),
    'standby-line': cents(0),
  };
  const liability = new Set(['everyday-card', 'promo-card', 'personal-loan', 'standby-line']);
  const startFor: Record<string, CalendarDate> = { 'personal-loan': ctx.loanStart, 'promo-card': addDays(ctx.promoStart, -30) };
  for (const [key, open] of Object.entries(opening)) {
    const id = ids.get(key);
    if (!id) continue;
    const posted = drafts.filter((d) => d.accountKey === key && !d.pending && !d.splitOf).sort((a, b) => (a.date < b.date ? -1 : 1));
    const accountStart = startFor[key] ?? ctx.start;
    let balance = open;
    let index = 0;
    const snapshotDates: CalendarDate[] = [];
    for (let d = accountStart; d <= ctx.today; d = addDays(d, 1)) {
      if (dayOfWeek(d) === 0 || d === ctx.today || d === endOfMonth(d)) snapshotDates.push(d);
    }
    for (const date of snapshotDates) {
      while (index < posted.length && (posted[index]?.date ?? '9999') <= date) {
        const txn = posted[index];
        if (txn) balance = liability.has(key) ? subCents(balance, txn.amount) : addCents(balance, txn.amount);
        index += 1;
      }
      const isToday = date === ctx.today;
      db.insert(t.balanceSnapshots)
        .values({ accountId: id, date, amountCents: balance, source: 'plaid', confidence: 'verified', retrievedAt: ctx.nowIso })
        .onConflictDoNothing()
        .run();
      if (isToday) {
        writeBalance(db, {
          accountId: id,
          amount: balance,
          unknownReason: null,
          includesPending: false,
          provenance: { source: 'plaid', asOf: ctx.today, retrievedAt: ctx.nowIso, confidence: 'verified', evidenceNote: null },
        });
      }
    }
  }

  // Pay-in-full card: statement balance due on the 22nd = last month's charges.
  const everydayCard = ids.get('everyday-card');
  if (everydayCard) {
    const statementMonth = monthKey(addMonths(ctx.today, parts(ctx.today).day >= 22 ? 0 : -1));
    const statement = ctx.cardChargesByMonth.get(statementMonth) ?? cents(0);
    db.insert(t.accountTerms)
      .values({ id: 'demo-term-statement', accountId: everydayCard, key: 'last_statement_balance', amountCents: statement, source: 'plaid', asOf: ctx.today, retrievedAt: ctx.nowIso, confidence: 'verified', isDemo: true })
      .run();
  }

  // Manual auto loan: amortize forward from an opening balance; the manual entry is 12 days old.
  const autoLoan = ids.get('auto-loan');
  if (autoLoan) {
    let balance = cents(1890000);
    let manualValue = balance;
    const asOf = addDays(ctx.today, -12);
    for (let m = startOfMonth(ctx.start); m <= ctx.today; m = addMonths(m, 1)) {
      const paymentDate = dateInMonth(parts(m).year, parts(m).month, 15);
      if (paymentDate > ctx.today) break;
      balance = subCents(addCents(balance, monthlyInterest(balance, basisPoints(740))), cents(52000));
      if (paymentDate <= asOf) {
        manualValue = balance;
        db.insert(t.balanceSnapshots)
          .values({ accountId: autoLoan, date: paymentDate, amountCents: balance, source: 'manual', confidence: 'user_confirmed', retrievedAt: ctx.nowIso })
          .onConflictDoNothing()
          .run();
      }
    }
    writeBalance(db, {
      accountId: autoLoan,
      amount: manualValue,
      unknownReason: null,
      provenance: { source: 'manual', asOf, retrievedAt: ctx.nowIso, confidence: 'user_confirmed', evidenceNote: 'Lender payoff quote' },
    });
  }

  // 401(k): quarterly manual entries; the latest is 61 days old (stale at the 30-day default).
  const k401 = ids.get('401k');
  if (k401) {
    const latest = cents(1843210);
    const points = [-61, -152, -243, -334, -425, -516].map((offset, i) => ({ date: addDays(ctx.today, offset), amount: subCents(latest, cents(i * 61250)) }));
    for (const p of points) {
      if (p.date < ctx.start) continue;
      db.insert(t.balanceSnapshots)
        .values({ accountId: k401, date: p.date, amountCents: p.amount, source: 'manual', confidence: 'user_confirmed', retrievedAt: ctx.nowIso })
        .onConflictDoNothing()
        .run();
    }
    writeBalance(db, {
      accountId: k401,
      amount: latest,
      unknownReason: null,
      provenance: { source: 'manual', asOf: addDays(ctx.today, -61), retrievedAt: ctx.nowIso, confidence: 'user_confirmed', evidenceNote: 'Q3 statement PDF' },
    });
  }
}

interface DemoHolding {
  symbol: string | null;
  name: string;
  type: 'equity' | 'etf' | 'mutual_fund' | 'crypto' | 'cash';
  quantity: string;
  price: string | null;
  valueCents: number;
  costBasisCents: number | null;
}

function writeDemoHoldings(db: Db, ids: Map<string, string>, ctx: { today: CalendarDate; nowIso: string; start: CalendarDate; rng: () => number }): void {
  let priceDate = addDays(ctx.today, -1);
  while (dayOfWeek(priceDate) === 0 || dayOfWeek(priceDate) === 6) priceDate = addDays(priceDate, -1);
  const portfolios: Record<string, { holdings: DemoHolding[]; reportedAdjustment: number }> = {
    'brokerage-a': {
      reportedAdjustment: 0,
      holdings: [
        { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', type: 'etf', quantity: '18.5', price: '287.12', valueCents: 531172, costBasisCents: 452250 },
        { symbol: 'VXUS', name: 'Vanguard Total International Stock ETF', type: 'etf', quantity: '25', price: '64.30', valueCents: 160750, costBasisCents: 149800 },
        { symbol: null, name: 'Cash', type: 'cash', quantity: '312.45', price: '1', valueCents: 31245, costBasisCents: 31245 },
      ],
    },
    'margin-brokerage': {
      reportedAdjustment: 0,
      holdings: [
        { symbol: 'AAPL', name: 'Apple Inc.', type: 'equity', quantity: '30', price: '241.10', valueCents: 723300, costBasisCents: 561000 },
        { symbol: 'NVDA', name: 'NVIDIA Corp.', type: 'equity', quantity: '40', price: '138.55', valueCents: 554200, costBasisCents: null },
        { symbol: 'SCHD', name: 'Schwab US Dividend Equity ETF', type: 'etf', quantity: '60', price: '27.84', valueCents: 167040, costBasisCents: 171900 },
        { symbol: null, name: 'Cash (margin)', type: 'cash', quantity: '-2150.00', price: '1', valueCents: -215000, costBasisCents: null },
      ],
    },
    crypto: {
      reportedAdjustment: 317,
      holdings: [
        { symbol: 'BTC', name: 'Bitcoin', type: 'crypto', quantity: '0.0821', price: '98450.20', valueCents: 808276, costBasisCents: 512000 },
        { symbol: 'ETH', name: 'Ethereum', type: 'crypto', quantity: '1.25', price: '3612.44', valueCents: 451555, costBasisCents: 398000 },
      ],
    },
    'roth-ira-a': {
      reportedAdjustment: 0,
      holdings: [
        { symbol: 'FXAIX', name: 'Fidelity 500 Index Fund', type: 'mutual_fund', quantity: '42.3', price: '216.50', valueCents: 915795, costBasisCents: 780000 },
        { symbol: null, name: 'Cash', type: 'cash', quantity: '80.12', price: '1', valueCents: 8012, costBasisCents: 8012 },
      ],
    },
    'roth-ira-b': {
      reportedAdjustment: 0,
      holdings: [{ symbol: 'VOO', name: 'Vanguard S&P 500 ETF', type: 'etf', quantity: '9.2', price: '545.31', valueCents: 501685, costBasisCents: 455000 }],
    },
  };
  for (const [key, portfolio] of Object.entries(portfolios)) {
    const accountId = ids.get(key);
    if (!accountId) continue;
    portfolio.holdings.forEach((h, index) => {
      db.insert(t.holdings)
        .values({
          id: `demo-holding-${key}-${index}`,
          accountId,
          symbol: h.symbol,
          name: h.name,
          securityType: h.type,
          quantity: h.quantity,
          priceDollars: h.price,
          priceAsOf: h.type === 'crypto' || h.type === 'cash' ? ctx.today : priceDate,
          valueCents: h.valueCents,
          costBasisCents: h.costBasisCents,
          source: 'plaid',
          retrievedAt: ctx.nowIso,
          isDemo: true,
        })
        .run();
    });
    const equity = addCents(sumCents(portfolio.holdings.map((h) => cents(h.valueCents))), cents(portfolio.reportedAdjustment));
    // History: monthly points drifting up toward today's value.
    for (let i = 17; i >= 1; i -= 1) {
      const date = endOfMonth(addMonths(ctx.today, -i));
      if (date < ctx.start) continue;
      const factor = 1000 - i * 14 + Math.floor(ctx.rng() * 40) - 20;
      db.insert(t.balanceSnapshots)
        .values({ accountId, date, amountCents: scaleCents(equity, `${factor / 1000}`), source: 'plaid', confidence: 'verified', retrievedAt: ctx.nowIso })
        .onConflictDoNothing()
        .run();
    }
    writeBalance(db, {
      accountId,
      amount: equity,
      unknownReason: null,
      provenance: { source: 'plaid', asOf: ctx.today, retrievedAt: ctx.nowIso, confidence: 'verified', evidenceNote: null },
    });
  }
}

function writeDemoBudgets(db: Db, today: CalendarDate): void {
  const plan: Array<[string, number, boolean]> = [
    ['housing', 165000, false],
    ['utilities', 15000, false],
    ['groceries', 50000, false],
    ['dining', 32000, false],
    ['transportation', 22000, false],
    ['insurance', 8300, true],
    ['subscriptions', 9000, false],
    ['shopping', 15000, false],
    ['health', 5000, true],
    ['giving', 42500, false],
    ['interest-fees', 8000, false],
  ];
  for (let i = 6; i >= 0; i -= 1) {
    const month = monthKey(addMonths(today, -i));
    for (const [categoryId, amount, rollover] of plan) {
      db.insert(t.budgets).values({ id: `demo-budget-${month}-${categoryId}`, month, categoryId, amountCents: amount, rollover }).run();
    }
  }
}

function writeDemoDecisions(db: Db, nowIso: string): void {
  const confirmed: Array<[string, number | null]> = [
    ['oakridge residential', null],
    ['beam fiber', null],
    ['prairie power', null],
    ['steadfast insurance', null],
    ['chatassist', null],
    ['tunewave', 1099],
    ['modelworks', null],
    ['animestream', null],
    ['quill gold', null],
    ['daily brief', null],
  ];
  for (const [merchantKey, acknowledged] of confirmed) {
    db.insert(t.recurringDecisions).values({ merchantKey, status: 'confirmed', acknowledgedAmountCents: acknowledged, decidedAt: nowIso }).run();
  }
}
