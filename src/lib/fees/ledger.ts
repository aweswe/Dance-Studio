/**
 * Fee-ledger helpers. A payment "covers" the calendar month in its
 * `for_month` column (backfilled to the paid_at month for history).
 * The current month is due when no confirmed payment covers it.
 */

export interface LedgerPayment {
  /** Month the payment covers ("YYYY-MM-DD"); falls back to paid_at. */
  for_month: string | null;
  paid_at: string;
  status?: string | null;
  amount?: number | null;
}

/** "YYYY-MM" key for a date or timestamp. */
export function monthKey(input: Date | string): string {
  const d = input instanceof Date ? input : new Date(input);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** First-of-month ISO date for a YYYY-MM key or Date. */
export function monthStartIso(input: Date | string): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}$/.test(input)) {
    return `${input}-01`;
  }
  const d = input instanceof Date ? input : new Date(input);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/** Consecutive month starts for a monthly, quarterly, half-yearly, or annual plan. */
export function coverageMonths(plan: string, from: Date = new Date()): string[] {
  const count =
    plan === 'annual' ? 12 : plan === 'half-yearly' ? 6 : plan === 'quarterly' ? 3 : 1;
  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    months.push(monthStartIso(new Date(from.getFullYear(), from.getMonth() + i, 1)));
  }
  return months;
}

/** Total confirmed rupees paid toward a specific calendar month ("YYYY-MM"). */
export function sumPaidForMonth(payments: LedgerPayment[], targetMonthKey: string): number {
  let total = 0;
  for (const p of payments) {
    if (!isConfirmed(p)) continue;
    const key = p.for_month ? monthKey(p.for_month) : p.paid_at ? monthKey(p.paid_at) : null;
    if (key === targetMonthKey) {
      total += Number(p.amount ?? 0);
    }
  }
  return total;
}

/** Outstanding balance summary for a month, accounting for partial payments. */
export function monthBalanceSummary(
  payments: LedgerPayment[],
  expectedFee: number,
  now: Date = new Date(),
) {
  const key = monthKey(now);
  const paidAmount = sumPaidForMonth(payments, key);
  const confirmedThisMonth = payments.some((p) => {
    if (!isConfirmed(p)) return false;
    const pKey = p.for_month ? monthKey(p.for_month) : p.paid_at ? monthKey(p.paid_at) : null;
    return pKey === key;
  });
  const balanceDue = Math.max(0, expectedFee - paidAmount);
  const isPartial = paidAmount > 0 && balanceDue > 0;
  const isFullyPaid = paidAmount >= expectedFee || (confirmedThisMonth && expectedFee <= 0);
  return {
    monthKey: key,
    expectedFee,
    paidAmount,
    balanceDue,
    isPartial,
    isFullyPaid,
  };
}

export const FEE_DUE_DAY = 7;

export function isConfirmed(p: LedgerPayment): boolean {
  // Strictly require confirmed status. Pending and rejected payments NEVER count as confirmed.
  return p.status === 'confirmed';
}

/** Month keys covered by the given payments. */
export function coveredMonthKeys(payments: LedgerPayment[]): Set<string> {
  const covered = new Set<string>();
  for (const p of payments) {
    if (!isConfirmed(p)) continue;
    if (p.for_month) covered.add(monthKey(p.for_month));
    else if (p.paid_at) covered.add(monthKey(p.paid_at));
  }
  return covered;
}

/** True when a payment covers the given month. */
export function isMonthCovered(payments: LedgerPayment[], date: Date): boolean {
  return coveredMonthKeys(payments).has(monthKey(date));
}

/** True when the current month is uncovered. */
export function isDue(payments: LedgerPayment[], now: Date = new Date()): boolean {
  return !isMonthCovered(payments, now);
}

/** True when the fee for the current month is uncovered AND today is past the 7th. */
export function isOverdue(payments: LedgerPayment[], now: Date = new Date()): boolean {
  return isDue(payments, now) && now.getDate() > FEE_DUE_DAY;
}

/** Resolves standardized fee due date and overdue status. */
export function getFeeDueDate(now: Date = new Date()): { dueDateStr: string; isPastDue: boolean } {
  const monthName = now.toLocaleDateString('en-IN', { month: 'short' });
  const year = now.getFullYear();
  return {
    dueDateStr: `7 ${monthName} ${year}`,
    isPastDue: now.getDate() > FEE_DUE_DAY,
  };
}

/** Monthly fee with the app's fallback when a programme has none set. */
export function monthlyAmount(feesMonthly: number | null | undefined): number {
  return feesMonthly && feesMonthly > 0 ? feesMonthly : 2500;
}

export function quarterlyAmount(
  feesQuarterly: number | null | undefined,
  feesMonthly: number | null | undefined,
): number {
  if (feesQuarterly && feesQuarterly > 0) return feesQuarterly;
  return monthlyAmount(feesMonthly) * 3;
}

export function applySiblingDiscount(amount: number, siblingCount: number, percent = 10): number {
  if (siblingCount < 2) return amount;
  return Math.round(amount * (1 - percent / 100));
}

/** The last `count` month starts, oldest first (for the 12-month grid). */
export function trailingMonths(now: Date = new Date(), count = 12): Date[] {
  const months: Date[] = [];
  for (let i = count - 1; i >= 0; i--) {
    months.push(new Date(now.getFullYear(), now.getMonth() - i, 1));
  }
  return months;
}
