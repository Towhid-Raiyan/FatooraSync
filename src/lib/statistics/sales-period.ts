import type { SalesMode } from "./sales-types";

// Period calculations for Sales analytics. Every calendar day is a Riyadh
// calendar day (Saudi Arabia is UTC+3 year-round, no DST), so a "day" runs
// from 21:00 UTC the previous date to 21:00 UTC. Keeping the boundaries as
// date keys plus exact UTC instants lets the server query [start, endExclusive)
// while the client uses the same helpers for navigation without duplicating
// date logic or depending on the browser's own timezone.

export const SALES_MIN_YEAR = 2000;
export const SALES_MAX_YEAR = 2100;
export const SALES_MIN_DATE_KEY = "2000-01-01";

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SalesDateParts {
  year: number;
  month: number;
  day: number;
}

export interface SalesPeriod {
  mode: SalesMode;
  anchorDate: string;
  startDate: string;
  endDate: string;
  start: Date;
  endExclusive: Date;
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

export function parseSalesDateKey(value: string): SalesDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isSupportedSalesDateKey(value: string): boolean {
  const parts = parseSalesDateKey(value);
  return parts !== null && parts.year >= SALES_MIN_YEAR && parts.year <= SALES_MAX_YEAR;
}

export function salesDateKeyToUtcDate(value: string): Date {
  const parts = parseSalesDateKey(value);
  if (!parts) throw new Error(`Invalid sales date key: ${value}`);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

export function addDaysToDateKey(value: string, days: number): string {
  const date = salesDateKeyToUtcDate(value);
  return dateKeyFromUtcDate(new Date(date.getTime() + days * DAY_MS));
}

export function getRiyadhDateKey(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + RIYADH_OFFSET_MS);
  return dateKeyFromParts(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

function riyadhDayStartUtc(dateKey: string): Date {
  return new Date(salesDateKeyToUtcDate(dateKey).getTime() - RIYADH_OFFSET_MS);
}

export function getSalesPeriod(
  mode: SalesMode,
  anchorDate: string,
  todayKey: string = getRiyadhDateKey()
): SalesPeriod {
  const anchor = parseSalesDateKey(anchorDate);
  if (!anchor) throw new Error(`Invalid sales anchor date: ${anchorDate}`);
  const today = parseSalesDateKey(todayKey);
  if (!today) throw new Error(`Invalid sales today date: ${todayKey}`);

  const normalizedAnchor = dateKeyFromParts(anchor.year, anchor.month, anchor.day);
  let startDate: string;
  let endDate: string;

  if (mode === "day") {
    startDate = normalizedAnchor;
    endDate = normalizedAnchor;
  } else if (mode === "week") {
    // Weeks run Monday to Sunday, matching the approved design preview.
    const anchorUtcDay = new Date(Date.UTC(anchor.year, anchor.month - 1, anchor.day)).getUTCDay();
    const daysSinceMonday = (anchorUtcDay + 6) % 7;
    startDate = addDaysToDateKey(normalizedAnchor, -daysSinceMonday);
    endDate = addDaysToDateKey(startDate, 6);
  } else if (mode === "month") {
    const lastDay = new Date(Date.UTC(anchor.year, anchor.month, 0)).getUTCDate();
    startDate = dateKeyFromParts(anchor.year, anchor.month, 1);
    endDate = dateKeyFromParts(anchor.year, anchor.month, lastDay);
  } else if (mode === "quarter") {
    const startMonth = Math.floor((anchor.month - 1) / 3) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(Date.UTC(anchor.year, endMonth, 0)).getUTCDate();
    startDate = dateKeyFromParts(anchor.year, startMonth, 1);
    endDate = dateKeyFromParts(anchor.year, endMonth, lastDay);
  } else {
    startDate = dateKeyFromParts(anchor.year, 1, 1);
    endDate = dateKeyFromParts(anchor.year, 12, 31);
  }

  return {
    mode,
    anchorDate: normalizedAnchor,
    startDate,
    endDate,
    start: riyadhDayStartUtc(startDate),
    endExclusive: riyadhDayStartUtc(addDaysToDateKey(endDate, 1)),
    includesToday: startDate <= todayKey && todayKey <= endDate,
  };
}

// Moves to the period one step before/after the one containing anchorDate and
// returns that period's first date, matching how the date field shows the
// active period after using the prev/next buttons.
export function shiftSalesAnchor(
  mode: SalesMode,
  anchorDate: string,
  direction: -1 | 1,
  todayKey: string = getRiyadhDateKey()
): string {
  const period = getSalesPeriod(mode, anchorDate, todayKey);
  if (mode === "day") return addDaysToDateKey(period.startDate, direction);
  if (mode === "week") return addDaysToDateKey(period.startDate, direction * 7);

  const start = salesDateKeyToUtcDate(period.startDate);
  const year = start.getUTCFullYear();
  const monthIndex = start.getUTCMonth();
  if (mode === "month") {
    const shifted = new Date(Date.UTC(year, monthIndex + direction, 1));
    return dateKeyFromUtcDate(shifted);
  }
  if (mode === "quarter") {
    const shifted = new Date(Date.UTC(year, monthIndex + direction * 3, 1));
    return dateKeyFromUtcDate(shifted);
  }
  return dateKeyFromParts(year + direction, 1, 1);
}

export function canGoSalesPeriod(
  mode: SalesMode,
  anchorDate: string,
  direction: -1 | 1,
  todayKey: string = getRiyadhDateKey()
): boolean {
  const period = getSalesPeriod(mode, anchorDate, todayKey);
  if (direction > 0) {
    const current = getSalesPeriod(mode, todayKey, todayKey);
    return period.startDate < current.startDate;
  }
  const target = getSalesPeriod(mode, shiftSalesAnchor(mode, anchorDate, -1, todayKey), todayKey);
  const targetStart = salesDateKeyToUtcDate(target.startDate);
  return targetStart.getUTCFullYear() >= SALES_MIN_YEAR;
}
