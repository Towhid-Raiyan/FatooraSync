import { describe, it, expect } from "vitest";
import {
  CostingInputError,
  MAX_COST_NOTE_LENGTH,
  parseCostAmount,
  parseCostCategory,
  parseCostDate,
  parseCostEntryCreate,
  parseCostEntryPatch,
  parseCostNote,
  parseCostPaymentMethod,
} from "./costing-input";

const TODAY = "2026-12-23";

describe("costing-input", () => {
  it("accepts positive amounts with up to two decimals and normalizes to 2dp", () => {
    expect(parseCostAmount(120)).toBe("120.00");
    expect(parseCostAmount("145.5")).toBe("145.50");
    expect(parseCostAmount("0.01")).toBe("0.01");
  });

  it("rejects zero, negative, non-numeric, over-precision and oversized amounts", () => {
    for (const value of [0, -5, "abc", "", null, 1.234, 100_000_000]) {
      expect(() => parseCostAmount(value)).toThrow(CostingInputError);
    }
  });

  it("parses calendar dates and rejects malformed or future dates", () => {
    expect(parseCostDate(TODAY, TODAY).toISOString()).toBe("2026-12-23T00:00:00.000Z");
    expect(() => parseCostDate("2026-02-29", TODAY)).toThrow(CostingInputError);
    expect(() => parseCostDate("2026-12-24", TODAY)).toThrow(CostingInputError);
    expect(() => parseCostDate("23/12/2026", TODAY)).toThrow(CostingInputError);
  });

  it("maps category keys to the Prisma enum and rejects unknown categories", () => {
    expect(parseCostCategory("rent")).toBe("RENT");
    expect(parseCostCategory("MAINTENANCE")).toBe("MAINTENANCE");
    expect(() => parseCostCategory("tax")).toThrow(CostingInputError);
    expect(() => parseCostCategory(undefined)).toThrow(CostingInputError);
  });

  it("only allows CASH or BANK as payment methods", () => {
    expect(parseCostPaymentMethod("cash")).toBe("CASH");
    expect(parseCostPaymentMethod("BANK")).toBe("BANK");
    expect(() => parseCostPaymentMethod("CREDIT")).toThrow(CostingInputError);
    expect(() => parseCostPaymentMethod(undefined)).toThrow(CostingInputError);
  });

  it("trims notes, stores blanks as null and enforces the length cap", () => {
    expect(parseCostNote("  fuel  ")).toBe("fuel");
    expect(parseCostNote("   ")).toBeNull();
    expect(parseCostNote(null)).toBeNull();
    expect(() => parseCostNote("x".repeat(MAX_COST_NOTE_LENGTH + 1))).toThrow(CostingInputError);
  });

  it("defaults the create payment method to CASH and requires the core fields", () => {
    const parsed = parseCostEntryCreate(
      { amount: "50", date: TODAY, category: "other" },
      TODAY
    );
    expect(parsed).toMatchObject({
      amount: "50.00",
      category: "OTHER",
      note: null,
      paymentMethod: "CASH",
    });
    expect(() => parseCostEntryCreate({ date: TODAY, category: "other" }, TODAY)).toThrow(
      CostingInputError
    );
    expect(() => parseCostEntryCreate(null, TODAY)).toThrow(CostingInputError);
  });

  it("patches only provided fields and rejects an empty patch", () => {
    const patch = parseCostEntryPatch({ amount: 10, note: "  " }, TODAY);
    expect(patch).toEqual({ amount: "10.00", note: null });
    expect(() => parseCostEntryPatch({}, TODAY)).toThrow(CostingInputError);
  });
});
