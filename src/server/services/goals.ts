import { eq } from 'drizzle-orm';
import { addDays, addMonthsToKey, daysBetween, formatMonthKey, monthKey, parts, type CalendarDate } from '@shared/dates/calendar';
import { balanceAsOf } from '@shared/domain/networth';
import { derivedFigure, sumFigures, unknownFigure } from '@shared/domain/provenance';
import { monthlyEquivalent } from '@shared/domain/schedule';
import { addCents, averageCents, cents, divideCentsCeil, divideCentsFloor, formatMoney, multiplyCents, parseMoney, periodsToCover, ratioBasisPoints, subCents, sumCents, type Cents } from '@shared/money/cents';
import type { GoalDto, GoalInput, GoalsResponse } from '@shared/schemas/api';
import type { Figure } from '@shared/schemas/primitives';
import type { Db } from '../db/client';
import { listSnapshots } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { spendingByMonth } from './aggregates';
import { sinkingFunds } from './budgets';
import { promoTrackers } from './debt';
import type { Ledger } from './ledger';

const NO_PACE = 'Not enough history to measure pace.';
const NOTHING_RECORDED = 'Nothing linked or recorded yet.';

export interface EssentialMonthly {
  figure: Figure;
  breakdown: Array<{ label: string; amount: Cents; basis: string }>;
}

/**
 * Essential monthly expenses = essential fixed commitments (monthly equivalent; includes giving,
 * rent, loan payments, utilities, insurance reserve) + the 3-full-month average of essential
 * variable categories not already covered by a commitment (groceries, transportation, health).
 */
export function essentialMonthly(ledger: Ledger): EssentialMonthly {
  const breakdown: EssentialMonthly['breakdown'] = [];
  const covered = new Set<string>();
  for (const c of ledger.commitments) {
    if (!c.essential) continue;
    if (c.categoryId) covered.add(c.categoryId);
    // Several gifts to the same recipient are one commitment line.
    const existing = breakdown.find((line) => line.label === c.name);
    if (existing) {
      existing.amount = addCents(existing.amount, monthlyEquivalent(c));
      existing.basis = 'Monthly, several gifts';
      continue;
    }
    breakdown.push({ label: c.name, amount: monthlyEquivalent(c), basis: c.cadence === 'monthly' ? (c.approximate ? 'About, monthly' : 'Monthly') : 'Monthly reserve' });
  }
  const spending = spendingByMonth(ledger);
  const months = ledger.coverage.completeMonthsBefore(monthKey(ledger.today), 3);
  const variable = [...ledger.categories.values()].filter((c) => c.isEssential && c.treatment === 'expense' && !covered.has(c.id));
  if (months.length > 0) {
    for (const category of variable) {
      const average = averageCents(months.map((m) => spending.get(m)?.get(category.id) ?? cents(0))) ?? cents(0);
      if (average > 0) breakdown.push({ label: category.name, amount: average, basis: `${months.length}-month average` });
    }
  }
  if (breakdown.length === 0) {
    return { figure: unknownFigure('No essential commitments or spending history yet.'), breakdown };
  }
  const total = sumCents(breakdown.map((b) => b.amount));
  const figure = derivedFigure(
    total,
    [],
    ledger.today,
    months.length > 0
      ? `Fixed essential commitments plus the average of essential variable spending over ${months.length} fully covered month${months.length === 1 ? '' : 's'}.`
      : 'Fixed essential commitments only (no fully covered month of spending yet).',
  );
  return { figure, breakdown };
}

export function emergencyTarget(ledger: Ledger): { target: Cents | null; strong: Cents | null } {
  const essential = essentialMonthly(ledger).figure;
  const months = ledger.household?.emergencyReserve ?? { targetMonths: 2, strongMonths: 4 };
  if (essential.cents === null) return { target: null, strong: null };
  return { target: multiplyCents(essential.cents, months.targetMonths), strong: multiplyCents(essential.cents, months.strongMonths) };
}

function resolveAccountIds(ledger: Ledger, refs: readonly string[]): string[] {
  return refs.flatMap((ref) => {
    if (ref.startsWith('key:')) {
      const row = ledger.accountRows.find((a) => a.configKey === ref.slice(4) && a.retiredAt === null && a.supersededByAccountId === null);
      if (row) return [row.id];
      // A manual twin that was superseded hands over to its linked account.
      const superseded = ledger.accountRows.find((a) => a.configKey === ref.slice(4));
      return superseded?.supersededByAccountId ? [superseded.supersededByAccountId] : [];
    }
    return [ref];
  });
}

function monthsUntil(today: CalendarDate, target: CalendarDate): number {
  const a = parts(today);
  const b = parts(target);
  return Math.max(0, (b.year - a.year) * 12 + (b.month - a.month));
}

function paceFromSnapshots(db: Db, accountIds: readonly string[], today: CalendarDate): Cents | null {
  const snapshots = listSnapshots(db).filter((s) => accountIds.includes(s.accountId));
  let now = cents(0);
  let then = cents(0);
  for (const id of accountIds) {
    const points = snapshots.filter((s) => s.accountId === id);
    const current = balanceAsOf(points, today);
    const past = balanceAsOf(points, addDays(today, -90));
    if (!current || !past || current.amount === null || past.amount === null) return null;
    now = addCents(now, current.amount);
    then = addCents(then, past.amount);
  }
  return divideCentsFloor(subCents(now, then), 3);
}

export function goalsResponse(db: Db, ledger: Ledger): GoalsResponse {
  const rows = db.select().from(t.goals).all().sort((a, b) => a.sortOrder - b.sortOrder);
  const contributions = db.select().from(t.goalContributions).all();
  const funds = sinkingFunds(db, ledger);
  const promos = promoTrackers(ledger);
  const essential = essentialMonthly(ledger);
  const goals: GoalDto[] = rows.map((row) => {
    const linkedIds = resolveAccountIds(ledger, JSON.parse(row.linkedAccountIdsJson) as string[]);
    const linkedFigures = linkedIds.map((id) => ({ figure: ledger.figures.get(id) ?? unknownFigure('Linked account missing.'), label: id }));
    const goalContributions = contributions.filter((c) => c.goalId === row.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    const contributed = sumCents(goalContributions.map((c) => cents(c.amountCents)));
    const links = linkedIds.map((id) => {
      const account = ledger.accountsById.get(id);
      return account ? `${account.institutionName} ${account.name}${account.mask ? ` ••${account.mask}` : ''}` : 'Account';
    });
    const base = {
      id: row.id,
      name: row.name,
      kind: row.kind,
      targetDate: row.targetDate,
      links,
      notes: row.notes,
      contributions: goalContributions.map((c) => ({ id: c.id, date: c.date, amount: cents(c.amountCents), note: c.note })),
      strongTarget: null as Cents | null,
    };

    if (row.kind === 'emergency_reserve') {
      const { target, strong } = emergencyTarget(ledger);
      const total = sumFigures(linkedFigures);
      const current: Figure = linkedFigures.length === 0 && goalContributions.length === 0 ? unknownFigure(NOTHING_RECORDED) : total.unknownCount > 0 ? unknownFigure('A linked reserve account balance is unknown.') : derivedFigure(addCents(total.cents, contributed), linkedFigures.map((l) => l.figure), ledger.today, 'Balance of the linked reserve account.');
      const targetFigure = target === null ? unknownFigure('Needs essential-expense history.') : derivedFigure(target, [essential.figure], ledger.today, `${ledger.household?.emergencyReserve.targetMonths ?? 2} months of essential expenses.`);
      const pace = paceFromSnapshots(db, linkedIds, ledger.today);
      const progressBps = target !== null && current.cents !== null && target > 0 ? Math.min(10000, ratioBasisPoints(current.cents, target) ?? 0) : null;
      const shortfall = target !== null && current.cents !== null ? subCents(target, current.cents) : null;
      let status: GoalDto['status'] = 'unknown';
      let detail = 'Needs a known balance and essential-expense history.';
      let projected: string | null = null;
      if (shortfall !== null) {
        if (shortfall <= 0) {
          status = 'complete';
          detail = strong !== null && current.cents !== null && current.cents >= strong ? 'Strong: 4+ months covered.' : 'Target reached. 4 months is strong.';
        } else if (pace !== null && pace > 0) {
          const months = periodsToCover(shortfall, pace) ?? 0;
          projected = formatMonthKey(addMonthsToKey(monthKey(ledger.today), months));
          status = 'on_track';
          detail = `Growing about ${formatMoney(pace)} a month.`;
        } else if (pace === null) {
          detail = NO_PACE;
        } else {
          status = 'behind';
          detail = 'Not growing over the last 3 months.';
        }
      }
      return { ...base, target: targetFigure, current, progressBps, requiredMonthly: null, currentPace: pace, projectedCompletion: projected, status, statusDetail: detail, strongTarget: strong };
    }

    if (row.kind === 'debt_payoff') {
      const promo = promos.find((p) => linkedIds.includes(p.accountId));
      const current = promo ? promo.remaining : sumFigures(linkedFigures).unknownCount > 0 ? unknownFigure('Balance unknown.') : derivedFigure(sumFigures(linkedFigures).cents, linkedFigures.map((l) => l.figure), ledger.today, 'Linked account balance.');
      const start = row.startCents !== null ? cents(row.startCents) : promo ? addCents(promo.originalAmount, promo.fee) : null;
      const progressBps = start !== null && current.cents !== null && start > 0 ? Math.max(0, Math.min(10000, ratioBasisPoints(subCents(start, current.cents), start) ?? 0)) : null;
      const months = row.targetDate ? monthsUntil(ledger.today, row.targetDate) : null;
      const required = promo?.requiredPayment ?? (current.cents !== null && months ? divideCentsCeil(current.cents, Math.max(1, months)) : null);
      const pace = promo?.effectivePromoPaydown ?? null;
      let status: GoalDto['status'] = 'unknown';
      let detail = 'Needs a known balance.';
      let projected: string | null = null;
      if (current.cents !== null) {
        if (current.cents <= 0) {
          status = 'complete';
          detail = 'Paid off.';
        } else if (pace !== null && pace > 0) {
          const monthsNeeded = periodsToCover(current.cents, pace) ?? 0;
          projected = formatMonthKey(addMonthsToKey(monthKey(ledger.today), monthsNeeded));
          status = promo && (promo.status === 'on_track' || promo.status === 'paid_off') ? 'on_track' : 'behind';
          detail = status === 'on_track' ? 'On pace to clear it before the deadline.' : `Paying down about ${formatMoney(pace)} a month; ${formatMoney(required ?? cents(0))} is needed.`;
        } else if (pace === null) {
          detail = NO_PACE;
        } else {
          status = 'behind';
          detail = 'No paydown in recent months.';
        }
      }
      const target: Figure = { status: 'known', cents: cents(0), explanation: 'Pay to zero.', provenance: null, staleDays: null };
      return { ...base, target, current, progressBps, requiredMonthly: required, currentPace: pace, projectedCompletion: projected, status, statusDetail: detail };
    }

    if (row.kind === 'sinking_fund') {
      const fund = funds.find((f) => f.id === row.linkedSinkingFundId);
      const targetCents = fund?.target ?? (row.targetCents === null ? null : cents(row.targetCents));
      const funded = fund?.funded ?? null;
      const plannedByNow = fund?.accruedToDate ?? null;
      // Only a linked account or a recorded contribution shows that money was set aside.
      const confirmed = funded !== null || goalContributions.length > 0;
      const current: Figure = !confirmed ? unknownFigure(targetCents === null ? 'Set a target to start accruing.' : NOTHING_RECORDED) : derivedFigure(addCents(funded ?? cents(0), contributed), [], ledger.today, fund?.fundedSource === 'linked_account' ? 'Linked account balance.' : 'Accrued to date at the monthly set-aside.');
      const target: Figure = targetCents === null ? unknownFigure(fund?.targetNote ?? 'Cost not set yet.') : { status: 'known', cents: targetCents, explanation: fund?.targetNote ?? null, provenance: null, staleDays: null };
      const remainingMonths = fund?.monthsRemaining ?? (row.targetDate ? monthsUntil(ledger.today, row.targetDate) : null);
      const basis = current.cents ?? plannedByNow;
      const needed = targetCents !== null && basis !== null ? subCents(targetCents, basis) : null;
      const required = needed !== null && remainingMonths !== null ? (needed <= 0 ? cents(0) : divideCentsCeil(needed, Math.max(1, remainingMonths))) : null;
      const progressBps = targetCents !== null && current.cents !== null && targetCents > 0 ? Math.min(10000, ratioBasisPoints(current.cents, targetCents) ?? 0) : null;
      let status: GoalDto['status'];
      if (targetCents === null) status = 'needs_target';
      else if (current.cents === null) status = plannedByNow === null ? 'unknown' : 'assumed';
      else if (current.cents >= targetCents) status = 'complete';
      else if (plannedByNow === null) status = 'unknown';
      else status = current.cents >= plannedByNow ? 'on_track' : 'behind';
      const setAside = required === null ? '' : ` Set aside ${formatMoney(required)} a month to be ready by the due date.`;
      const detail =
        targetCents === null
          ? 'Set the cost to get a monthly set-aside.'
          : status === 'complete'
            ? 'Fully funded.'
            : status === 'assumed' && plannedByNow !== null
              ? `Plan: ${formatMoney(plannedByNow)} by now. Nothing recorded shows it was set aside.${setAside}`
              : setAside.trim() || NOTHING_RECORDED;
      return { ...base, target, current, progressBps, requiredMonthly: required, currentPace: fund?.monthlyAccrual ?? null, projectedCompletion: row.targetDate ? formatMonthKey(monthKey(row.targetDate)) : null, status, statusDetail: detail };
    }

    // savings
    const linkedTotal = sumFigures(linkedFigures);
    const current: Figure = linkedIds.length === 0 && goalContributions.length === 0 ? unknownFigure(NOTHING_RECORDED) : linkedTotal.unknownCount > 0 ? unknownFigure('A linked account balance is unknown.') : derivedFigure(addCents(linkedTotal.cents, contributed), linkedFigures.map((l) => l.figure), ledger.today, linkedIds.length > 0 ? 'Linked account balance plus contributions.' : 'Sum of recorded contributions.');
    const targetCents = row.targetCents === null ? null : cents(row.targetCents);
    const target: Figure = targetCents === null ? unknownFigure('Amount TBD.') : { status: 'known', cents: targetCents, explanation: null, provenance: null, staleDays: null };
    const months = row.targetDate ? monthsUntil(ledger.today, row.targetDate) : null;
    const needed = targetCents !== null && current.cents !== null ? subCents(targetCents, current.cents) : null;
    const required = needed !== null && months !== null ? (needed <= 0 ? cents(0) : divideCentsCeil(needed, Math.max(1, months))) : null;
    const pace = linkedIds.length > 0 ? paceFromSnapshots(db, linkedIds, ledger.today) : averageContribution(goalContributions.map((c) => ({ date: c.date, amount: cents(c.amountCents) })), ledger.today);
    const progressBps = targetCents !== null && current.cents !== null && targetCents > 0 ? Math.min(10000, ratioBasisPoints(current.cents, targetCents) ?? 0) : null;
    let status: GoalDto['status'] = targetCents === null ? 'needs_target' : 'unknown';
    let detail = targetCents === null ? 'Set a target amount to see the monthly contribution.' : (current.explanation ?? 'Needs a known balance.');
    let projected: string | null = null;
    if (needed !== null) {
      if (needed <= 0) {
        status = 'complete';
        detail = 'Target reached.';
      } else if (pace !== null && pace > 0) {
        projected = formatMonthKey(addMonthsToKey(monthKey(ledger.today), periodsToCover(needed, pace) ?? 0));
        status = required !== null && pace >= required ? 'on_track' : 'behind';
        detail = status === 'on_track' ? 'On pace for the target date.' : `Contributing ${formatMoney(pace)} a month; ${formatMoney(required ?? cents(0))} is needed.`;
      } else if (pace === null && linkedIds.length > 0) {
        detail = NO_PACE;
      } else {
        status = 'behind';
        detail = linkedIds.length > 0 ? 'Not growing over the last 3 months.' : 'No contributions in the last 3 months.';
      }
    }
    return { ...base, target, current, progressBps, requiredMonthly: required, currentPace: pace, projectedCompletion: projected, status, statusDetail: detail };
  });
  return { goals, essentialMonthly: essential.figure, essentialBreakdown: essential.breakdown };
}

function averageContribution(items: ReadonlyArray<{ date: CalendarDate; amount: Cents }>, today: CalendarDate): Cents | null {
  const recent = items.filter((i) => daysBetween(i.date, today) <= 90);
  if (recent.length === 0) return null;
  return divideCentsFloor(sumCents(recent.map((i) => i.amount)), 3);
}


export function createGoal(db: Db, input: GoalInput, today: CalendarDate): string {
  const id = newId();
  db.insert(t.goals)
    .values({
      id,
      name: input.name,
      kind: input.kind,
      targetCents: input.target.trim() === '' ? null : parseMoney(input.target),
      targetDate: input.targetDate === '' ? null : input.targetDate,
      linkedAccountIdsJson: JSON.stringify(input.linkedAccountIds),
      startDate: today,
      notes: input.notes.trim() === '' ? null : input.notes.trim(),
      sortOrder: 100,
    })
    .run();
  return id;
}

export function updateGoal(db: Db, id: string, input: GoalInput): void {
  db.update(t.goals)
    .set({
      name: input.name,
      targetCents: input.target.trim() === '' ? null : parseMoney(input.target),
      targetDate: input.targetDate === '' ? null : input.targetDate,
      linkedAccountIdsJson: JSON.stringify(input.linkedAccountIds),
      notes: input.notes.trim() === '' ? null : input.notes.trim(),
    })
    .where(eq(t.goals.id, id))
    .run();
}

export function deleteGoal(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(t.goalContributions).where(eq(t.goalContributions.goalId, id)).run();
    tx.delete(t.goals).where(eq(t.goals.id, id)).run();
  });
}

export function addContribution(db: Db, goalId: string, input: { date: CalendarDate; amount: string; note: string }): void {
  db.insert(t.goalContributions)
    .values({ id: newId(), goalId, date: input.date, amountCents: parseMoney(input.amount), note: input.note.trim() === '' ? null : input.note.trim() })
    .run();
}

export function deleteContribution(db: Db, id: string): void {
  db.delete(t.goalContributions).where(eq(t.goalContributions.id, id)).run();
}
