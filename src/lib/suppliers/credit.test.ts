import { describe, expect, it } from "vitest";
import {
  allocateCreditPayment,
  evaluateCreditPaymentForm,
  formatCents,
  formatSupplierCreditPaymentReceiptNumber,
  moneyToCents,
  parseCreditAmount,
  type CreditReceiptBalance,
} from "./credit";

function receipt(
  id: string,
  number: number,
  createdAt: string,
  total: string,
  allocated: string = "0.00"
): CreditReceiptBalance {
  return {
    id,
    number,
    createdAt,
    grandTotalCents: moneyToCents(total),
    allocatedCents: moneyToCents(allocated),
  };
}

describe("supplier credit helpers", () => {
  it("formats tenant-scoped supplier payment receipt numbers as SP-0001", () => {
    expect(formatSupplierCreditPaymentReceiptNumber(1)).toBe("SP-0001");
    expect(formatSupplierCreditPaymentReceiptNumber(42)).toBe("SP-0042");
    expect(formatSupplierCreditPaymentReceiptNumber(9999)).toBe("SP-9999");
    expect(formatSupplierCreditPaymentReceiptNumber(10000)).toBe("SP-10000");
  });

  it("allocates a supplier payment oldest-first across credit purchases", () => {
    const plan = allocateCreditPayment(
      [
        receipt("newer", 20, "2026-12-10T10:00:00Z", "500.00"),
        receipt("older", 8, "2026-11-15T10:00:00Z", "300.00"),
      ],
      45000
    );
    expect(plan.outstandingBeforeCents).toBe(80000);
    expect(plan.remainingAfterCents).toBe(35000);
    expect(
      plan.allocations.map((a) => [a.documentId, formatCents(a.amountCents), formatCents(a.remainingAfterCents)])
    ).toEqual([
      ["older", "300.00", "0.00"],
      ["newer", "150.00", "350.00"],
    ]);
  });

  it("shares the customer amount parser and form evaluator", () => {
    expect(parseCreditAmount("700.5")).toEqual({ ok: true, cents: 70050, amount: "700.50" });
    expect(parseCreditAmount("1.005")).toEqual({ ok: false, error: "too_many_decimals" });
    expect(evaluateCreditPaymentForm("700", "1000.00")).toMatchObject({
      error: null,
      amount: "700.00",
      remainingAfter: "300.00",
    });
    expect(evaluateCreditPaymentForm("1000.01", "1000.00").error).toBe("exceeds");
  });
});
