import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/config";
import { StatisticsClient } from "@/components/statistics/statistics-client";
import { getQuarterRange, getCurrentQuarter } from "@/lib/statistics/quarter-range";
import { getVatSummary } from "@/lib/statistics/get-vat-summary";
import { getSalesReport } from "@/lib/statistics/get-sales-summary";
import { getCostingReport } from "@/lib/statistics/get-costing-report";
import { getRiyadhDateKey } from "@/lib/statistics/sales-period";

export default async function StatisticsPage() {
  const session = await auth();
  if (session!.user.role !== "OWNER") {
    redirect("/");
  }
  const tenantId = session!.user.tenantId;
  const now = new Date();
  const today = getRiyadhDateKey(now);
  const current = getCurrentQuarter();
  const { start, end } = getQuarterRange(current.year, current.quarter);
  const [{ outgoingVat, incomingVat, netPayable }, initialSales, initialCosting] = await Promise.all([
    getVatSummary(tenantId, start, end),
    getSalesReport(tenantId, "day", today, now),
    getCostingReport(tenantId, "month", today, now),
  ]);

  return (
    <StatisticsClient
      initial={{ year: current.year, quarter: current.quarter, outgoingVat, incomingVat, netPayable }}
      initialSales={initialSales}
      initialCosting={initialCosting}
    />
  );
}
