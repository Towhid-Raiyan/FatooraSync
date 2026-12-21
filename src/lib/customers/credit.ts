// Pure money/allocation helpers for the customer credit sub-ledger.
//
// The database stores money as DECIMAL(12,2), but all arithmetic here is done
// in integer halalas (cents) so allocations always add up exactly and never
// drift through binary floating-point rounding. Keep this module free of
// server-only imports: the payment dialog reuses the parser/formatter.

export const MAX_CREDIT_AMOUNT_CENTS = 999_999_999_999; // SAR 9,999,999,999.99

export type CreditAmountParseError =
  | "required"
  | "invalid"
  | "not_positive"
  | "too_many_decimals"
  | "too_large";

export type CreditAmountParseResult =
  | { ok: true; cents: number; amount: string }
  | { ok: false; error: CreditAmountParseError };

/**
 * Parse a user/API-entered SAR amount into integer halalas. At most two
 * decimal places are accepted -- never rounded silently -- and the result is
 * always strictly positive.
 */
export function parseCreditAmount(value: unknown): CreditAmountParseResult {
  let raw: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { ok: false, error: "invalid" };
    raw = String(value);
  } else if (typeof value === "string") {
    raw = value.trim();
  } else {
    return { ok: false, error: value == null ? "required" : "invalid" };
  }

  if (!raw) return { ok: false, error: "required" };

  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return { ok: false, error: "invalid" };

  const [, sign, wholePart, fractionPart] = match;
  if (fractionPart !== undefined && fractionPart.length > 2) {
    return { ok: false, error: "too_many_decimals" };
  }

  // Guard against an absurd integer part before multiplying into Number.
  const wholeDigits = wholePart.replace(/^0+(?=\d)/, "");
  if (wholeDigits.length > 10) return { ok: false, error: "too_large" };

  const whole = Number(wholeDigits);
  const fraction = fractionPart === undefined ? 0 : Number(fractionPart.padEnd(2, "0"));
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents) || cents > MAX_CREDIT_AMOUNT_CENTS) {
    return { ok: false, error: "too_large" };
  }
  if (sign === "-" || cents <= 0) return { ok: false, error: "not_positive" };

  return { ok: true, cents, amount: formatCents(cents) };
}

/** Exact two-decimal string representation of integer halalas. */
export function formatCents(cents: number): string {
  const safe = Math.trunc(cents);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** Convert a database Decimal / numeric value (max 2dp) into integer halalas. */
export function moneyToCents(value: { toString(): string } | number | string): number {
  const raw = String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) throw new RangeError(`Invalid money value: ${raw}`);
  const [, sign, wholePart, fractionPart = ""] = match;
  // Prisma Decimal(12,2) strings never carry meaningful digits past 2dp, but
  // tolerate trailing zeros while rejecting real sub-halala precision.
  if (/[1-9]/.test(fractionPart.slice(2))) {
    throw new RangeError(`Money value has sub-halala precision: ${raw}`);
  }
  const whole = Number(wholePart);
  const fraction = Number((fractionPart + "00").slice(0, 2));
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents) || cents > MAX_CREDIT_AMOUNT_CENTS) {
    throw new RangeError(`Money value is out of range: ${raw}`);
  }
  return sign === "-" ? -cents : cents;
}

export interface CreditReceiptBalance {
  id: string;
  number: number;
  createdAt: string | Date;
  grandTotalCents: number;
  allocatedCents?: number;
  /** Optional tie-breaker; receipt numbers are already unique per tenant. */
  customerId?: string;
}

export interface CreditAllocation {
  documentId: string;
  documentNumber: number;
  amountCents: number;
  remainingBeforeCents: number;
  remainingAfterCents: number;
}

function timeOf(value: string | Date): number {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(time)) throw new RangeError("Invalid receipt createdAt");
  return time;
}

/** Oldest receipt first; createdAt ascending, then receipt number ascending. */
export function compareCreditReceiptsOldestFirst(
  a: Pick<CreditReceiptBalance, "createdAt" | "number">,
  b: Pick<CreditReceiptBalance, "createdAt" | "number">
): number {
  const diff = timeOf(a.createdAt) - timeOf(b.createdAt);
  return diff !== 0 ? diff : a.number - b.number;
}

/** Amount still owed on one credit receipt; never negative. */
export function receiptRemainingCents(receipt: Pick<CreditReceiptBalance, "grandTotalCents" | "allocatedCents">): number {
  return Math.max(0, receipt.grandTotalCents - (receipt.allocatedCents ?? 0));
}

/** Total open credit across a customer's credit receipts. */
export function totalOutstandingCents(
  receipts: Pick<CreditReceiptBalance, "grandTotalCents" | "allocatedCents">[]
): number {
  return receipts.reduce((sum, receipt) => sum + receiptRemainingCents(receipt), 0);
}

export interface CreditAllocationPlan {
  allocations: CreditAllocation[];
  outstandingBeforeCents: number;
  remainingAfterCents: number;
}

/**
 * Allocate one payment across open credit receipts oldest-first. Pure and
 * all-or-nothing: if the payment exceeds what is owed, throws RangeError
 * without returning a partial plan. Zero-remaining receipts are skipped.
 */
export function allocateCreditPayment(
  receipts: CreditReceiptBalance[],
  paymentCents: number
): CreditAllocationPlan {
  if (!Number.isSafeInteger(paymentCents) || paymentCents <= 0) {
    throw new RangeError("Payment amount must be a positive integer number of halalas");
  }

  const ordered = [...receipts].sort(compareCreditReceiptsOldestFirst);
  for (const receipt of ordered) {
    const allocated = receipt.allocatedCents ?? 0;
    if (!Number.isSafeInteger(receipt.grandTotalCents) || receipt.grandTotalCents < 0) {
      throw new RangeError("Receipt total must be a non-negative integer number of halalas");
    }
    if (!Number.isSafeInteger(allocated) || allocated < 0 || allocated > receipt.grandTotalCents) {
      throw new RangeError("Receipt allocations exceed its total");
    }
  }

  const outstandingBeforeCents = totalOutstandingCents(ordered);
  if (paymentCents > outstandingBeforeCents) {
    throw new RangeError("Payment exceeds the outstanding credit");
  }

  let left = paymentCents;
  const allocations: CreditAllocation[] = [];
  for (const receipt of ordered) {
    if (left === 0) break;
    const remainingBeforeCents = receiptRemainingCents(receipt);
    if (remainingBeforeCents === 0) continue;
    const amountCents = Math.min(left, remainingBeforeCents);
    allocations.push({
      documentId: receipt.id,
      documentNumber: receipt.number,
      amountCents,
      remainingBeforeCents,
      remainingAfterCents: remainingBeforeCents - amountCents,
    });
    left -= amountCents;
  }

  if (left !== 0) {
    // Defensive: total check above should make this unreachable.
    throw new RangeError("Payment could not be fully allocated");
  }

  return {
    allocations,
    outstandingBeforeCents,
    remainingAfterCents: outstandingBeforeCents - paymentCents,
  };
}

/** Tenant-scoped payment-receipt serial, e.g. 1 -> "CP-0001". */
export function formatCreditPaymentReceiptNumber(number: number): string {
  return `CP-${String(number).padStart(4, "0")}`;
}

export type CreditPaymentFormError = CreditAmountParseError | "exceeds";

export interface CreditPaymentEvaluation {
  error: CreditPaymentFormError | null;
  amount: string | null;
  amountCents: number | null;
  remainingAfter: string | null;
  remainingAfterCents: number | null;
}

/**
 * Validate a raw payment-dialog amount against the current outstanding credit
 * and compute the remaining-after preview. Shared by the dialog's live preview
 * and its submit guard so both always agree with the server's parse rules.
 */
export function evaluateCreditPaymentForm(
  rawAmount: unknown,
  outstanding: string
): CreditPaymentEvaluation {
  const outstandingCents = moneyToCents(outstanding);
  const parsed = parseCreditAmount(rawAmount);
  if (!parsed.ok) {
    return {
      error: parsed.error,
      amount: null,
      amountCents: null,
      remainingAfter: null,
      remainingAfterCents: null,
    };
  }
  const remainingAfterCents = outstandingCents - parsed.cents;
  if (remainingAfterCents < 0) {
    return {
      error: "exceeds",
      amount: parsed.amount,
      amountCents: parsed.cents,
      remainingAfter: null,
      remainingAfterCents: null,
    };
  }
  return {
    error: null,
    amount: parsed.amount,
    amountCents: parsed.cents,
    remainingAfter: formatCents(remainingAfterCents),
    remainingAfterCents,
  };
}

/** Half of the outstanding credit, floored to a whole halala (0 disables the shortcut). */
export function halfCreditAmountCents(outstandingCents: number): number {
  if (!Number.isSafeInteger(outstandingCents) || outstandingCents <= 0) return 0;
  return Math.floor(outstandingCents / 2);
}
