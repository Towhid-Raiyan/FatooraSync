import type { CostCategory, PaymentMethod, Prisma } from "@prisma/client";
import { withTenant } from "@/lib/db/tenant-context";
import { getRiyadhDateKey } from "./sales-period";
import {
  costingDateKeyFromDate,
  costingDateKeyToUtcDate,
  getCostingPeriod,
} from "./costing-period";
import type {
  CostingCategoryKey,
  CostingEntryDto,
  CostingKpi,
  CostingKpis,
  CostingMode,
  CostingReport,
} from "./costing-types";

export interface CostEntryRow {
  id: string;
  entryDate: Date;
  amount: Prisma.Decimal | number | string;
  category: CostCategory;
  note: string | null;
  paymentMethod: PaymentMethod;
}

export function toCostingEntryDto(row: CostEntryRow): CostingEntryDto {
  return {
    id: row.id,
    date: costingDateKeyFromDate(row.entryDate),
    amount: Number(row.amount).toFixed(2),
    category: row.category.toLowerCase() as CostingCategoryKey,
    note: row.note && row.note.trim() !== "" ? row.note : null,
    paymentMethod: row.paymentMethod === "BANK" ? "BANK" : "CASH",
  };
}

function toKpi(sum: Prisma.Decimal | null | undefined, count: number | undefined): CostingKpi {
  return {
    amount: Number(sum ?? 0).toFixed(2),
    count: count ?? 0,
  };
}

function dateRangeFilter(startDateKey: string, endDateKey: string) {
  return {
    gte: costingDateKeyToUtcDate(startDateKey),
    lte: costingDateKeyToUtcDate(endDateKey),
  };
}

// Costing report for one Statistics -> Costing view:
// - entries: every cost entry inside the selected day/month/year period
// - kpis: today / this month / this year totals (always relative to the
//   Riyadh business day, independent of the period being browsed)
// All queries run through withTenant, so another tenant's entries can never
// be read or counted.
export async function getCostingReport(
  tenantId: string,
  mode: CostingMode,
  anchorDate: string,
  now: Date = new Date()
): Promise<CostingReport> {
  const today = getRiyadhDateKey(now);
  const period = getCostingPeriod(mode, anchorDate, today);
  const todayPeriod = getCostingPeriod("day", today, today);
  const monthPeriod = getCostingPeriod("month", today, today);
  const yearPeriod = getCostingPeriod("year", today, today);

  const [rows, todayAgg, monthAgg, yearAgg] = await withTenant(tenantId, (txn) =>
    Promise.all([
      txn.costEntry.findMany({
        where: { entryDate: dateRangeFilter(period.startDate, period.endDate) },
        orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          entryDate: true,
          amount: true,
          category: true,
          note: true,
          paymentMethod: true,
        },
      }),
      txn.costEntry.aggregate({
        where: { entryDate: dateRangeFilter(todayPeriod.startDate, todayPeriod.endDate) },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      txn.costEntry.aggregate({
        where: { entryDate: dateRangeFilter(monthPeriod.startDate, monthPeriod.endDate) },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      txn.costEntry.aggregate({
        where: { entryDate: dateRangeFilter(yearPeriod.startDate, yearPeriod.endDate) },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ])
  );

  const kpis: CostingKpis = {
    today: toKpi(todayAgg._sum?.amount, todayAgg._count?._all),
    month: toKpi(monthAgg._sum?.amount, monthAgg._count?._all),
    year: toKpi(yearAgg._sum?.amount, yearAgg._count?._all),
  };

  return {
    mode: period.mode,
    anchorDate: period.anchorDate,
    startDate: period.startDate,
    endDate: period.endDate,
    today,
    isLive: period.includesToday,
    entries: rows.map(toCostingEntryDto),
    kpis,
  };
}
