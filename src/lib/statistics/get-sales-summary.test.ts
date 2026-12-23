import { describe, it, expect } from "vitest";
import { aggregateSalesRows } from "./get-sales-summary";

describe("aggregateSalesRows", () => {
  it("splits sales into cash, bank, credit and total buckets", () => {
    const totals = aggregateSalesRows([
      { paymentMethod: "CASH", grandTotal: "100.10" },
      { paymentMethod: "CASH", grandTotal: "50.20" },
      { paymentMethod: "BANK", grandTotal: "230.25" },
      { paymentMethod: "CREDIT", grandTotal: "49.45" },
    ]);

    expect(totals.cash).toEqual({ amount: "150.30", receipts: 2 });
    expect(totals.bank).toEqual({ amount: "230.25", receipts: 1 });
    expect(totals.credit).toEqual({ amount: "49.45", receipts: 1 });
    expect(totals.unspecified).toEqual({ amount: "0.00", receipts: 0 });
    expect(totals.total).toEqual({ amount: "430.00", receipts: 4 });
  });

  it("keeps legacy receipts without a payment method in an unspecified bucket", () => {
    const totals = aggregateSalesRows([
      { paymentMethod: null, grandTotal: 20 },
      { paymentMethod: "SOMETHING_ELSE", grandTotal: "5.50" },
      { paymentMethod: "CASH", grandTotal: "10.00" },
    ]);

    expect(totals.cash).toEqual({ amount: "10.00", receipts: 1 });
    expect(totals.unspecified).toEqual({ amount: "25.50", receipts: 2 });
    expect(totals.total).toEqual({ amount: "35.50", receipts: 3 });
  });

  it("adds decimals in halalas without floating-point drift", () => {
    const totals = aggregateSalesRows([
      { paymentMethod: "CASH", grandTotal: 0.1 },
      { paymentMethod: "CASH", grandTotal: 0.2 },
      { paymentMethod: "BANK", grandTotal: "0.07" },
    ]);

    expect(totals.cash.amount).toBe("0.30");
    expect(totals.bank.amount).toBe("0.07");
    expect(totals.total.amount).toBe("0.37");
  });

  it("returns zeroed buckets when there are no rows", () => {
    const totals = aggregateSalesRows([]);
    for (const key of ["cash", "bank", "credit", "unspecified", "total"] as const) {
      expect(totals[key]).toEqual({ amount: "0.00", receipts: 0 });
    }
  });
});
