import type { CostingMode } from "./costing-types";
import {
  addDaysToDateKey,
  getRiyadhDateKey,
  parseSalesDateKey,
  salesDateKeyToUtcDate,
} from "./sales-period";

// Period calculations for Costing. Unlike Sales (which filters timestamped
// receipts by Riyadh day boundaries), CostEntry.entryDate is already a
// calendar date with no time component, so periods are pure date-key ranges:
// "day" is one date key, "month" is the calendar month, "year" the calendar
// year. Navigation mirrors the Sales period helpers so both tabs feel the
// same: next is blocked once the current (today's) period is reached.

export const COSTING_MIN_YEAR = 2000;
export const COSTING_MAX_YEAR = 2100;

export interface CostingPeriod {
  mode: CostingMode;
  anchorDate: string;
  startDate: string;
  endDate: string;
  includesToday: boolean;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function dateKeyFromParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function dateKeyFromUtcDate(date: Date): string {
  return dateKeyFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function getCostingPeriod(
  mode: CostingMode,
  anchorDate: string,
  todayKey: string = getRiyadhDateKey()
): CostingPeriod {
  const anchor = parseSalesDateKey(anchorDate);
  if (!anchor) throw new Error(`Invalid costing anchor date: ${anchorDate}`);
  const today = parseSalesDateKey(todayKey);
  if (!today) throw new Error(`Invalid costing today date: ${todayKey}`);

  const normalizedAnchor = dateKeyFromParts(anchor.year, anchor.month, anchor.day);
  let startDate: string;
  let endDate: string;

  if (mode === "day") {
    startDate = normalizedAnchor;
    endDate = normalizedAnchor;
  } else if (mode === "month") {
    const lastDay = new Date(Date.UTC(anchor.year, anchor.month, 0)).getUTCDate();
    startDate = dateKeyFromParts(anchor.year, anchor.month, 1);
    endDate = dateKeyFromParts(anchor.year, anchor.month, lastDay);
  } else {
    startDate = dateKeyFromParts(anchor.year, 1, 1);
    endDate = dateKeyFromParts(anchor.year, 12, 31);
  }

  return {
    mode,
    anchorDate: normalizedAnchor,
    startDate,
    endDate,
    includesToday: startDate <= todayKey && todayKey <= endDate,
  };
}

// Moves to the period one step before/after the one containing anchorDate and
// returns that period's first date (the same behaviour as Sales).
export function shiftCostingAnchor(
  mode: CostingMode,
  anchorDate: string,
  direction: -1 | 1,
  todayKey: string = getRiyadhDateKey()
): string {
  const period = getCostingPeriod(mode, anchorDate, todayKey);
  if (mode === "day") return addDaysToDateKey(period.startDate, direction);

  const start = salesDateKeyToUtcDate(period.startDate);
  const year = start.getUTCFullYear();
  if (mode === "month") {
    const shifted = new Date(Date.UTC(year, start.getUTCMonth() + direction, 1));
    return dateKeyFromUtcDate(shifted);
  }
  return dateKeyFromParts(year + direction, 1, 1);
}

export function canGoCostingPeriod(
  mode: CostingMode,
  anchorDate: string,
  direction: -1 | 1,
  todayKey: string = getRiyadhDateKey()
): boolean {
  const period = getCostingPeriod(mode, anchorDate, todayKey);
  if (direction > 0) {
    const current = getCostingPeriod(mode, todayKey, todayKey);
    return period.startDate < current.startDate;
  }
  const target = getCostingPeriod(mode, shiftCostingAnchor(mode, anchorDate, -1, todayKey), todayKey);
  const targetStart = salesDateKeyToUtcDate(target.startDate);
  return targetStart.getUTCFullYear() >= COSTING_MIN_YEAR;
}

export function isCurrentCostingPeriod(
  mode: CostingMode,
  anchorDate: string,
  todayKey: string = getRiyadhDateKey()
): boolean {
  const period = getCostingPeriod(mode, anchorDate, todayKey);
  const current = getCostingPeriod(mode, todayKey, todayKey);
  return period.startDate === current.startDate;
}

// CostEntry.entryDate is @db.Date; Prisma reads/writes it as UTC midnight, so
// converting to/from a YYYY-MM-DD key is timezone-safe in both directions.
export function costingDateKeyToUtcDate(dateKey: string): Date {
  return salesDateKeyToUtcDate(dateKey);
}

export function costingDateKeyFromDate(date: Date): string {
  return dateKeyFromUtcDate(date);
}
