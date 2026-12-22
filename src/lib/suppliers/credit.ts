// Pure money/allocation helpers for the supplier credit (payables) sub-ledger.
// Mirrors src/lib/customers/credit.ts and reuses its integer-halala arithmetic
// so supplier and customer allocations round identically. Keep this module
// free of server-only imports: the payment dialog reuses the parser/formatter.

export {
  MAX_CREDIT_AMOUNT_CENTS,
  allocateCreditPayment,
  compareCreditReceiptsOldestFirst,
  evaluateCreditPaymentForm,
  formatCents,
  halfCreditAmountCents,
  moneyToCents,
  parseCreditAmount,
  receiptRemainingCents,
  totalOutstandingCents,
} from "@/lib/customers/credit";

export type {
  CreditAllocation,
  CreditAllocationPlan,
  CreditAmountParseError,
  CreditAmountParseResult,
  CreditPaymentEvaluation,
  CreditPaymentFormError,
  CreditReceiptBalance,
} from "@/lib/customers/credit";

/** Tenant-scoped supplier payment-receipt serial, e.g. 1 -> "SP-0001". */
export function formatSupplierCreditPaymentReceiptNumber(number: number): string {
  return `SP-${String(number).padStart(4, "0")}`;
}
