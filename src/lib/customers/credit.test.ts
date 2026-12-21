import { describe, expect, it } from "vitest";
import {
  allocateCreditPayment,
  compareCreditReceiptsOldestFirst,
  evaluateCreditPaymentForm,
  formatCents,
  formatCreditPaymentReceiptNumber,
  halfCreditAmountCents,
  moneyToCents,
  parseCreditAmount,
  receiptRemainingCents,
  totalOutstandingCents,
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

describe("parseCreditAmount", () => {
  it("accepts positive amounts with zero, one, or two decimals", () => {
    expect(parseCreditAmount("700")).toEqual({ ok: true, cents: 70000, amount: "700.00" });
    expect(parseCreditAmount(" 700.5 ")).toEqual({ ok: true, cents: 70050, amount: "700.50" });
    expect(parseCreditAmount("0.01")).toEqual({ ok: true, cents: 1, amount: "0.01" });
    expect(parseCreditAmount(12.34)).toEqual({ ok: true, cents: 1234, amount: "12.34" });
    expect(parseCreditAmount("9999999999.99")).toEqual({
      ok: true,
      cents: 999_999_999_999,
      amount: "9999999999.99",
    });
  });

  it("requires an amount", () => {
    expect(parseCreditAmount("")).toEqual({ ok: false, error: "required" });
    expect(parseCreditAmount("   ")).toEqual({ ok: false, error: "required" });
    expect(parseCreditAmount(undefined)).toEqual({ ok: false, error: "required" });
    expect(parseCreditAmount(null)).toEqual({ ok: false, error: "required" });
  });

  it("rejects zero, negative, and malformed amounts", () => {
    expect(parseCreditAmount("0")).toEqual({ ok: false, error: "not_positive" });
    expect(parseCreditAmount("0.00")).toEqual({ ok: false, error: "not_positive" });
    expect(parseCreditAmount("-1")).toEqual({ ok: false, error: "not_positive" });
    expect(parseCreditAmount(-0.5)).toEqual({ ok: false, error: "not_positive" });
    expect(parseCreditAmount("abc")).toEqual({ ok: false, error: "invalid" });
    expect(parseCreditAmount("1,000")).toEqual({ ok: false, error: "invalid" });
    expect(parseCreditAmount("1e3")).toEqual({ ok: false, error: "invalid" });
    expect(parseCreditAmount(Number.NaN)).toEqual({ ok: false, error: "invalid" });
    expect(parseCreditAmount(Number.POSITIVE_INFINITY)).toEqual({ ok: false, error: "invalid" });
    expect(parseCreditAmount(true)).toEqual({ ok: false, error: "invalid" });
  });

  it("rejects more than two decimal places instead of rounding", () => {
    expect(parseCreditAmount("1.005")).toEqual({ ok: false, error: "too_many_decimals" });
    expect(parseCreditAmount("10.000")).toEqual({ ok: false, error: "too_many_decimals" });
    expect(parseCreditAmount("0.001")).toEqual({ ok: false, error: "too_many_decimals" });
  });

  it("rejects values beyond the DECIMAL(12,2) range", () => {
    expect(parseCreditAmount("10000000000.00")).toEqual({ ok: false, error: "too_large" });
    expect(parseCreditAmount("999999999999999999999")).toEqual({ ok: false, error: "too_large" });
  });
});

describe("money conversion and display helpers", () => {
  it("formats cents without floating-point drift", () => {
    expect(formatCents(0)).toBe("0.00");
    expect(formatCents(5)).toBe("0.05");
    expect(formatCents(300)).toBe("3.00");
    expect(formatCents(123456)).toBe("1234.56");
    expect(formatCents(70_000)).toBe("700.00");
  });

  it("converts database Decimal-like values to exact cents", () => {
    expect(moneyToCents("1000")).toBe(100000);
    expect(moneyToCents("700.50")).toBe(70050);
    expect(moneyToCents({ toString: () => "300.00" })).toBe(30000);
    expect(moneyToCents("12.34000")).toBe(1234);
    expect(() => moneyToCents("1.005")).toThrow(RangeError);
    expect(() => moneyToCents("nope")).toThrow(RangeError);
  });

  it("formats tenant-scoped payment receipt numbers as CP-0001", () => {
    expect(formatCreditPaymentReceiptNumber(1)).toBe("CP-0001");
    expect(formatCreditPaymentReceiptNumber(42)).toBe("CP-0042");
    expect(formatCreditPaymentReceiptNumber(9999)).toBe("CP-9999");
    expect(formatCreditPaymentReceiptNumber(10000)).toBe("CP-10000");
  });
});

describe("evaluateCreditPaymentForm", () => {
  it("accepts a partial payment and previews the remaining balance", () => {
    expect(evaluateCreditPaymentForm("700", "1000.00")).toEqual({
      error: null,
      amount: "700.00",
      amountCents: 70000,
      remainingAfter: "300.00",
      remainingAfterCents: 30000,
    });
  });

  it("accepts the exact full balance and shows zero remaining", () => {
    expect(evaluateCreditPaymentForm("1000.00", "1000.00")).toEqual({
      error: null,
      amount: "1000.00",
      amountCents: 100000,
      remainingAfter: "0.00",
      remainingAfterCents: 0,
    });
  });

  it("rejects overpayment without returning a negative preview", () => {
    expect(evaluateCreditPaymentForm("1000.01", "1000.00")).toMatchObject({
      error: "exceeds",
      amountCents: 100001,
      remainingAfter: null,
      remainingAfterCents: null,
    });
  });

  it("maps parse failures to the same error keys as the server parser", () => {
    expect(evaluateCreditPaymentForm("", "1000.00").error).toBe("required");
    expect(evaluateCreditPaymentForm("0", "1000.00").error).toBe("not_positive");
    expect(evaluateCreditPaymentForm("-5", "1000.00").error).toBe("not_positive");
    expect(evaluateCreditPaymentForm("1.005", "1000.00").error).toBe("too_many_decimals");
    expect(evaluateCreditPaymentForm("abc", "1000.00").error).toBe("invalid");
    expect(evaluateCreditPaymentForm("99999999999", "1000.00").error).toBe("too_large");
  });

  it("suggests half the outstanding balance floored to halalas", () => {
    expect(halfCreditAmountCents(100000)).toBe(50000);
    expect(formatCents(halfCreditAmountCents(30000))).toBe("150.00");
    expect(halfCreditAmountCents(3)).toBe(1);
    expect(halfCreditAmountCents(1)).toBe(0);
    expect(halfCreditAmountCents(0)).toBe(0);
    expect(halfCreditAmountCents(-100)).toBe(0);
    expect(halfCreditAmountCents(1.5)).toBe(0);
  });
});

describe("allocateCreditPayment", () => {
  it("handles the 1,000 credit -> pay 700 -> 300 remaining example", () => {
    const plan = allocateCreditPayment([receipt("r1", 1, "2026-12-01T10:00:00Z", "1000.00")], 70000);
    expect(plan.outstandingBeforeCents).toBe(100000);
    expect(plan.remainingAfterCents).toBe(30000);
    expect(plan.allocations).toEqual([
      {
        documentId: "r1",
        documentNumber: 1,
        amountCents: 70000,
        remainingBeforeCents: 100000,
        remainingAfterCents: 30000,
      },
    ]);
    expect(formatCents(plan.remainingAfterCents)).toBe("300.00");
  });

  it("applies a payment to the oldest open credit receipt first, regardless of input order", () => {
    const receipts = [
      receipt("newer", 20, "2026-12-10T10:00:00Z", "500.00"),
      receipt("oldest-paid", 5, "2026-11-01T10:00:00Z", "200.00", "200.00"),
      receipt("older-open", 8, "2026-11-15T10:00:00Z", "300.00"),
    ];
    const plan = allocateCreditPayment(receipts, 45000);
    expect(plan.outstandingBeforeCents).toBe(80000);
    expect(plan.remainingAfterCents).toBe(35000);
    expect(plan.allocations).toEqual([
      {
        documentId: "older-open",
        documentNumber: 8,
        amountCents: 30000,
        remainingBeforeCents: 30000,
        remainingAfterCents: 0,
      },
      {
        documentId: "newer",
        documentNumber: 20,
        amountCents: 15000,
        remainingBeforeCents: 50000,
        remainingAfterCents: 35000,
      },
    ]);
  });

  it("breaks createdAt ties oldest-first by receipt number", () => {
    const sameTime = "2026-12-01T00:00:00Z";
    const receipts = [
      receipt("r2", 2, sameTime, "100.00"),
      receipt("r1", 1, sameTime, "50.00"),
    ];
    expect([...receipts].sort(compareCreditReceiptsOldestFirst).map((r) => r.id)).toEqual(["r1", "r2"]);
    const plan = allocateCreditPayment(receipts, 7500);
    expect(plan.allocations.map((a) => [a.documentId, formatCents(a.amountCents)])).toEqual([
      ["r1", "50.00"],
      ["r2", "25.00"],
    ]);
  });

  it("clears every receipt exactly when the payment equals total outstanding", () => {
    const receipts = [
      receipt("r1", 1, "2026-12-01T00:00:00Z", "1000.00", "250.00"),
      receipt("r2", 2, "2026-12-02T00:00:00Z", "300.50"),
    ];
    const outstanding = totalOutstandingCents(receipts);
    expect(outstanding).toBe(105050);
    const plan = allocateCreditPayment(receipts, outstanding);
    expect(plan.remainingAfterCents).toBe(0);
    expect(plan.allocations).toEqual([
      {
        documentId: "r1",
        documentNumber: 1,
        amountCents: 75000,
        remainingBeforeCents: 75000,
        remainingAfterCents: 0,
      },
      {
        documentId: "r2",
        documentNumber: 2,
        amountCents: 30050,
        remainingBeforeCents: 30050,
        remainingAfterCents: 0,
      },
    ]);
    expect(plan.allocations.reduce((sum, a) => sum + a.amountCents, 0)).toBe(outstanding);

    const remainingByReceipt = new Map(receipts.map((r) => [r.id, r.allocatedCents ?? 0]));
    for (const allocation of plan.allocations) {
      remainingByReceipt.set(
        allocation.documentId,
        (remainingByReceipt.get(allocation.documentId) ?? 0) + allocation.amountCents
      );
    }
    expect(
      receipts.map((r) =>
        receiptRemainingCents({ grandTotalCents: r.grandTotalCents, allocatedCents: remainingByReceipt.get(r.id) })
      )
    ).toEqual([0, 0]);
  });

  it("allocates exact cents for fractional amounts without drift", () => {
    const receipts = [
      receipt("r1", 1, "2026-12-01T00:00:00Z", "0.10"),
      receipt("r2", 2, "2026-12-02T00:00:00Z", "0.20"),
    ];
    const plan = allocateCreditPayment(receipts, 29);
    expect(plan.allocations.map((a) => [a.documentId, a.amountCents, a.remainingAfterCents])).toEqual([
      ["r1", 10, 0],
      ["r2", 19, 1],
    ]);
    expect(plan.remainingAfterCents).toBe(1);
  });

  it("rejects overpayment, zero, negative, and non-finite payments", () => {
    const receipts = [receipt("r1", 1, "2026-12-01T00:00:00Z", "1000.00", "700.00")];
    expect(() => allocateCreditPayment(receipts, 30001)).toThrow(RangeError);
    expect(() => allocateCreditPayment(receipts, 0)).toThrow(RangeError);
    expect(() => allocateCreditPayment(receipts, -1)).toThrow(RangeError);
    expect(() => allocateCreditPayment(receipts, 1.5)).toThrow(RangeError);
    expect(() => allocateCreditPayment(receipts, Number.NaN)).toThrow(RangeError);
  });

  it("rejects corrupt inputs instead of producing negative balances", () => {
    expect(() =>
      allocateCreditPayment([receipt("r1", 1, "2026-12-01T00:00:00Z", "100.00", "100.01")], 1)
    ).toThrow(RangeError);
    expect(receiptRemainingCents({ grandTotalCents: 100, allocatedCents: 150 })).toBe(0);
    expect(() =>
      allocateCreditPayment([receipt("r1", 1, "2026-12-01T00:00:00Z", "0.00")], 1)
    ).toThrow(RangeError);
  });
});
