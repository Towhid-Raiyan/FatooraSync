import { describe, it, expect } from "vitest";
import {
  canGoCostingPeriod,
  costingDateKeyFromDate,
  costingDateKeyToUtcDate,
  getCostingPeriod,
  shiftCostingAnchor,
} from "./costing-period";

describe("costing-period", () => {
  const today = "2026-12-23";

  it("computes day, month and year ranges for an anchor date", () => {
    expect(getCostingPeriod("day", today, today)).toMatchObject({
      startDate: "2026-12-23",
      endDate: "2026-12-23",
      includesToday: true,
    });
    expect(getCostingPeriod("month", today, today)).toMatchObject({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      includesToday: true,
    });
    expect(getCostingPeriod("year", today, today)).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      includesToday: true,
    });
  });

  it("handles February in leap and non-leap years", () => {
    expect(getCostingPeriod("month", "2024-02-10", today).endDate).toBe("2024-02-29");
    expect(getCostingPeriod("month", "2026-02-10", today).endDate).toBe("2026-02-28");
  });

  it("marks periods outside today as not including today", () => {
    expect(getCostingPeriod("month", "2026-11-15", today).includesToday).toBe(false);
    expect(getCostingPeriod("day", "2026-12-22", today).includesToday).toBe(false);
  });

  it("shifts day, month and year periods by one step", () => {
    expect(shiftCostingAnchor("day", today, -1, today)).toBe("2026-12-22");
    expect(shiftCostingAnchor("day", today, 1, today)).toBe("2026-12-24");
    expect(shiftCostingAnchor("month", today, -1, today)).toBe("2026-11-01");
    expect(shiftCostingAnchor("month", "2026-01-15", -1, today)).toBe("2025-12-01");
    expect(shiftCostingAnchor("month", today, 1, today)).toBe("2027-01-01");
    expect(shiftCostingAnchor("year", today, -1, today)).toBe("2025-01-01");
    expect(shiftCostingAnchor("year", today, 1, today)).toBe("2027-01-01");
  });

  it("blocks moving forward past the current period but allows going back", () => {
    expect(canGoCostingPeriod("day", today, 1, today)).toBe(false);
    expect(canGoCostingPeriod("day", today, -1, today)).toBe(true);
    expect(canGoCostingPeriod("day", "2026-12-22", 1, today)).toBe(true);

    expect(canGoCostingPeriod("month", "2026-12-01", 1, today)).toBe(false);
    expect(canGoCostingPeriod("month", today, 1, today)).toBe(false);
    expect(canGoCostingPeriod("month", today, -1, today)).toBe(true);

    expect(canGoCostingPeriod("year", today, 1, today)).toBe(false);
    expect(canGoCostingPeriod("year", today, -1, today)).toBe(true);
  });

  it("stops going back before the minimum supported year", () => {
    expect(canGoCostingPeriod("year", "2000-06-01", -1, today)).toBe(false);
    expect(canGoCostingPeriod("month", "2000-01-01", -1, today)).toBe(false);
    expect(canGoCostingPeriod("day", "2000-01-01", -1, today)).toBe(false);
  });

  it("converts date keys to UTC-midnight dates and back", () => {
    const date = costingDateKeyToUtcDate("2026-12-23");
    expect(date.toISOString()).toBe("2026-12-23T00:00:00.000Z");
    expect(costingDateKeyFromDate(date)).toBe("2026-12-23");
  });
});
