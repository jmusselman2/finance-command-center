/**
 * Transfer matching (invariant 3): a payment and its counterpart records are matched once,
 * including one-to-many (a $620.00 savings debit ↔ $618.75 + $1.25 loan credits).
 * Matched legs are transfers and never count as income or spending.
 */
import { daysBetween } from '../dates/calendar';
import { absCents, negCents, sumCents, type Cents } from '../money/cents';
import type { DomainTransaction } from './types';

export const TRANSFER_TEXT = /\b(transfer|xfer|payment|pmt|principal|autopay|auto pay|loan pmt|ach (debit|credit)|online banking|to savings|from savings|to checking|from checking)\b/iu;
export const MATCH_WINDOW_DAYS = 5;
const MAX_SUBSET_SIZE = 4;
const MAX_CANDIDATES_PER_ACCOUNT = 10;

export interface TransferMatchProposal {
  legIds: string[];
  /** Absolute amount moved. */
  amount: Cents;
}

function looksLikeTransfer(txn: DomainTransaction, transferCategoryIds: ReadonlySet<string>): boolean {
  if (txn.categoryId !== null && transferCategoryIds.has(txn.categoryId)) return true;
  return TRANSFER_TEXT.test(`${txn.merchantName} ${txn.description}`);
}

/**
 * Find unmatched transfers between the user's own accounts.
 * Rules: opposite signs, different accounts, equal absolute totals to the cent, dates within
 * MATCH_WINDOW_DAYS, and EVERY leg looks like a transfer (transfer category or transfer-like
 * text), so a same-amount purchase is never mistaken for a payment counterpart.
 * Pending rows and split parents are not matched; each transaction joins at most one match.
 */
export function proposeTransferMatches(
  transactions: readonly DomainTransaction[],
  transferCategoryIds: ReadonlySet<string>,
): TransferMatchProposal[] {
  const pool = transactions
    .filter((t) => !t.pending && t.transferMatchId === null && !t.isSplitParent && t.amount !== 0 && (t.categoryId === null || transferCategoryIds.has(t.categoryId) || TRANSFER_TEXT.test(`${t.merchantName} ${t.description}`)))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const used = new Set<string>();
  const proposals: TransferMatchProposal[] = [];

  // Pass 1: one-to-one, closest date wins.
  for (const out of pool) {
    if (used.has(out.id) || out.amount > 0) continue;
    let best: DomainTransaction | null = null;
    let bestGap = Number.MAX_SAFE_INTEGER;
    for (const inflow of pool) {
      if (used.has(inflow.id) || inflow.amount <= 0 || inflow.accountId === out.accountId) continue;
      if (inflow.amount !== negCents(out.amount)) continue;
      const gap = Math.abs(daysBetween(out.date, inflow.date));
      if (gap > MATCH_WINDOW_DAYS) continue;
      if (!looksLikeTransfer(out, transferCategoryIds) || !looksLikeTransfer(inflow, transferCategoryIds)) continue;
      if (gap < bestGap) {
        best = inflow;
        bestGap = gap;
      }
    }
    if (best) {
      used.add(out.id);
      used.add(best.id);
      proposals.push({ legIds: [out.id, best.id], amount: absCents(out.amount) });
    }
  }

  // Pass 2: one-to-many in either direction, counterparts all in one other account.
  for (const anchor of pool) {
    if (used.has(anchor.id) || !looksLikeTransfer(anchor, transferCategoryIds)) continue;
    const target = negCents(anchor.amount);
    const byAccount = new Map<string, DomainTransaction[]>();
    for (const t of pool) {
      if (used.has(t.id) || t.id === anchor.id || t.accountId === anchor.accountId) continue;
      if (Math.sign(t.amount) !== Math.sign(target)) continue;
      if (!looksLikeTransfer(t, transferCategoryIds)) continue;
      if (Math.abs(daysBetween(anchor.date, t.date)) > MATCH_WINDOW_DAYS) continue;
      const list = byAccount.get(t.accountId) ?? [];
      list.push(t);
      byAccount.set(t.accountId, list);
    }
    for (const candidates of byAccount.values()) {
      const subset = findSubsetSum(candidates.slice(0, MAX_CANDIDATES_PER_ACCOUNT), target);
      if (subset && subset.length >= 2) {
        used.add(anchor.id);
        for (const t of subset) used.add(t.id);
        proposals.push({ legIds: [anchor.id, ...subset.map((t) => t.id)], amount: absCents(anchor.amount) });
        break;
      }
    }
  }
  return proposals;
}

function findSubsetSum(candidates: readonly DomainTransaction[], target: Cents): DomainTransaction[] | null {
  const n = candidates.length;
  let best: DomainTransaction[] | null = null;
  const choose = (start: number, chosen: DomainTransaction[]): void => {
    if (best && best.length <= chosen.length) return;
    if (chosen.length >= 2 && sumCents(chosen.map((c) => c.amount)) === target) {
      best = [...chosen];
      return;
    }
    if (chosen.length >= MAX_SUBSET_SIZE) return;
    for (let i = start; i < n; i += 1) {
      const candidate = candidates[i];
      if (!candidate) continue;
      chosen.push(candidate);
      choose(i + 1, chosen);
      chosen.pop();
    }
  };
  choose(0, []);
  return best;
}

/** A match is valid only if its legs net to exactly zero. */
export function legsBalance(legAmounts: readonly Cents[]): boolean {
  return legAmounts.length >= 2 && sumCents(legAmounts) === 0;
}
