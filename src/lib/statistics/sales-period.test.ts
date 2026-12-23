import { describe, it, expect } from "vitest";
import {
  addDaysToDateKey,
  canGoSalesPeriod,
  getRiyadhDateKey,
  getSalesPeriod,
  isSupportedSalesDateKey,
  parseSalesDateKey,
  shiftSalesAnchor,
} from "./sales-period";

describe("sales-period", () => {
  it("uses the Riyadh calendar day, not the UTC day, for today", () => {
    expect(getRiyadhDateKey(new Date("2026-12-21T20:59:59.999Z"))).toBe("2026-12-21");
    expect(getRiyadhDateKey(new Date("2026-12-21T21:00:00.000Z"))).toBe("2026-12-22");
    expect(getRiyadhDateKey(new Date("2026-12-22T20:59:59.999Z"))).toBe("2026-12-22");
    expect(getRiyadhDateKey(new Date("2026-12-22T21:00:00.000Z"))).toBe("2026-12-23");
  });

  it("validates strict calendar dates and the supported year range", () => {
    expect(parseSalesDateKey("2026-12-22")).toEqual({ year: 2026, month: 12, day: 22 });
    expect(parseSalesDateKey("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseSalesDateKey("2026-02-29")).toBeNull();
    expect(parseSalesDateKey("2026-02-30")).toBeNull();
    expect(parseSalesDateKey("2026-13-01")).toBeNull();
    expect(parseSalesDateKey("2026-12-22T00:00:00Z")).toBeNull();
    expect(parseSalesDateKey("22-12-2026")).toBeNull();
    expect(isSupportedSalesDateKey("2026-12-22")).toBe(true);
    expect(isSupportedSalesDateKey("1999-12-31")).toBe(false);
    expect(isSupportedSalesDateKey("2101-01-01")).toBe(false);
  });

  it("builds day, week, month, quarter and year ranges", () => {
    expect(getSalesPeriod("day", "2026-12-22", "2026-12-22")).toMatchObject({
      startDate: "2026-12-22",
      endDate: "2026-12-22",
    });
    // Tuesday 22 Dec 2026 belongs to the Monday–Sunday week 21–27 Dec.
    expect(getSalesPeriod("week", "2026-12-22", "2026-12-22")).toMatchObject({
      startDate: "2026-12-21",
      endDate: "2026-12-27",
    });
    expect(getSalesPeriod("week", "2026-12-27", "2026-12-27")).toMatchObject({
      startDate: "2026-12-21",
      endDate: "2026-12-27",
    });
    expect(getSalesPeriod("week", "2025-12-31", "2026-12-22")).toMatchObject({
      startDate: "2025-12-29",
      endDate: "2026-01-04",
    });
    expect(getSalesPeriod("month", "2024-02-10", "2026-12-22")).toMatchObject({
      startDate: "2024-02-01",
      endDate: "2024-02-29",
    });
    expect(getSalesPeriod("quarter", "2026-11-20", "2026-12-22")).toMatchObject({
      startDate: "2026-10-01",
      endDate: "2026-12-31",
    });
    expect(getSalesPeriod("quarter", "2024-02-10", "2026-12-22")).toMatchObject({
      startDate: "2024-01-01",
      endDate: "2024-03-31",
    });
    expect(getSalesPeriod("year", "2026-12-22", "2026-12-22")).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
  });

  it("converts Riyadh day boundaries to exact half-open UTC instants", () => {
    const day = getSalesPeriod("day", "2026-12-22", "2026-12-22");
    expect(day.start.toISOString()).toBe("2026-12-21T21:00:00.000Z");
    expect(day.endExclusive.toISOString()).toBe("2026-12-22T21:00:00.000Z");

    const year = getSalesPeriod("year", "2026-06-01", "2026-12-22");
    expect(year.start.toISOString()).toBe("2025-12-31T21:00:00.000Z");
    expect(year.endExclusive.toISOString()).toBe("2026-12-31T21:00:00.000Z");
  });

  it("reports whether the period contains today", () => {
    expect(getSalesPeriod("day", "2026-12-22", "2026-12-22").includesToday).toBe(true);
    expect(getSalesPeriod("day", "2026-12-21", "2026-12-22").includesToday).toBe(false);
    expect(getSalesPeriod("week", "2026-12-24", "2026-12-22").includesToday).toBe(true);
    expect(getSalesPeriod("week", "2026-12-17", "2026-12-22").includesToday).toBe(false);
    expect(getSalesPeriod("month", "2026-12-01", "2026-12-22").includesToday).toBe(true);
    expect(getSalesPeriod("quarter", "2026-10-01", "2026-12-22").includesToday).toBe(true);
    expect(getSalesPeriod("year", "2026-01-01", "2026-12-22").includesToday).toBe(true);
    expect(getSalesPeriod("year", "2025-01-01", "2026-12-22").includesToday).toBe(false);
  });

  it("shifts to the first day of the previous/next period", () => {
    expect(shiftSalesAnchor("day", "2026-12-22", -1, "2026-12-22")).toBe("2026-12-21");
    expect(shiftSalesAnchor("day", "2026-12-22", 1, "2026-12-22")).toBe("2026-12-23");
    expect(shiftSalesAnchor("week", "2026-12-22", -1, "2026-12-22")).toBe("2026-12-14");
    expect(shiftSalesAnchor("week", "2026-12-22", 1, "2026-12-22")).toBe("2026-12-28");
    expect(shiftSalesAnchor("month", "2026-03-31", -1, "2026-12-22")).toBe("2026-02-01");
    expect(shiftSalesAnchor("month", "2026-01-15", 1, "2026-12-22")).toBe("2026-02-01");
    expect(shiftSalesAnchor("quarter", "2026-11-20", -1, "2026-12-22")).toBe("2026-07-01");
    expect(shiftSalesAnchor("quarter", "2026-10-01", 1, "2026-12-22")).toBe("2027-01-01");
    expect(shiftSalesAnchor("year", "2026-12-22", -1, "2026-12-22")).toBe("2025-01-01");
    expect(shiftSalesAnchor("year", "2026-12-22", 1, "2026-12-22")).toBe("2027-01-01");
  });

  it("blocks navigating into the future or before the supported minimum year", () => {
    expect(canGoSalesPeriod("day", "2026-12-22", 1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("day", "2026-12-21", 1, "2026-12-22")).toBe(true);
    expect(canGoSalesPeriod("week", "2026-12-24", 1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("week", "2026-12-17", 1, "2026-12-22")).toBe(true);
    expect(canGoSalesPeriod("month", "2026-12-01", 1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("quarter", "2026-10-01", 1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("year", "2026-01-01", 1, "2026-12-22")).toBe(false);

    expect(canGoSalesPeriod("day", "2000-01-01", -1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("day", "2000-01-02", -1, "2026-12-22")).toBe(true);
    expect(canGoSalesPeriod("year", "2000-06-01", -1, "2026-12-22")).toBe(false);
    expect(canGoSalesPeriod("year", "2001-06-01", -1, "2026-12-22")).toBe(true);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDaysToDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDateKey("2024-03-01", -1)).toBe("2024-02-29");
  });
});
