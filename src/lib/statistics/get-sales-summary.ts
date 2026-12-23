import { withTenant } from "@/lib/db/tenant-context";
import { getRiyadhDateKey, getSalesPeriod } from "./sales-period";
import type {
  SalesBreakdownKey,
  SalesBucket,
  SalesMode,
  SalesReport,
  SalesTotals,
} from "./sales-types";

interface SalesRow {
  paymentMethod: string | null;
  grandTotal: { toString(): string } | number | string;
}

function breakdownKey(paymentMethod: string | null): SalesBreakdownKey {
  if (paymentMethod === "CASH") return "cash";
  if (paymentMethod === "BANK") return "bank";
  if (paymentMethod === "CREDIT") return "credit";
  return "unspecified";
}

function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

// Sales are grouped in integer halalas (1 SAR = 100 halalas) so repeated
// decimal additions never drift by a cent. The total is built from the same
// buckets the pie displays, with legacy receipts (paymentMethod = null) kept in
// an "unspecified" bucket so the total always equals the sum of its slices.
export function aggregateSalesRows(rows: readonly SalesRow[]): SalesTotals {
  const cents: Record<SalesBreakdownKey, number> = {
    cash: 0,
    bank: 0,
    credit: 0,
    unspecified: 0,
  };
  const receipts: Record<SalesBreakdownKey, number> = {
    cash: 0,
    bank: 0,
    credit: 0,
    unspecified: 0,
  };

  for (const row of rows) {
    const key = breakdownKey(row.paymentMethod);
    cents[key] += Math.round(Number(row.grandTotal) * 100);
    receipts[key] += 1;
  }

  const bucket = (key: SalesBreakdownKey): SalesBucket => ({
    amount: formatCents(cents[key]),
    receipts: receipts[key],
  });
  const totalCents = cents.cash + cents.bank + cents.credit + cents.unspecified;
  const totalReceipts = receipts.cash + receipts.bank + receipts.credit + receipts.unspecified;

  return {
    cash: bucket("cash"),
    bank: bucket("bank"),
    credit: bucket("credit"),
    unspecified: bucket("unspecified"),
    total: { amount: formatCents(totalCents), receipts: totalReceipts },
  };
}

// Gross sales receipts (type SALES_RECEIPT) only: quotations are not sales and
// credit notes are reversals, not payment-method sales. The time window is
// half-open [start, endExclusive) so Riyadh-day boundaries are exact.
export async function getSalesReport(
  tenantId: string,
  mode: SalesMode,
  anchorDate: string,
  now: Date = new Date()
): Promise<SalesReport> {
  const today = getRiyadhDateKey(now);
  const period = getSalesPeriod(mode, anchorDate, today);
  const rows = await withTenant(tenantId, (txn) =>
    txn.document.findMany({
      where: {
        type: "SALES_RECEIPT",
        createdAt: { gte: period.start, lt: period.endExclusive },
      },
      select: { paymentMethod: true, grandTotal: true },
    })
  );

  return {
    mode: period.mode,
    anchorDate: period.anchorDate,
    startDate: period.startDate,
    endDate: period.endDate,
    today,
    isLive: period.includesToday,
    totals: aggregateSalesRows(rows),
  };
}
