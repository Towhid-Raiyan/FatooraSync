import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { assertOwnerRole } from "@/lib/rbac/require-owner";
import { getSalesReport } from "@/lib/statistics/get-sales-summary";
import {
  getRiyadhDateKey,
  isSupportedSalesDateKey,
} from "@/lib/statistics/sales-period";
import { isSalesMode } from "@/lib/statistics/sales-types";

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const ownerBlocked = assertOwnerRole(session.user.role);
  if (ownerBlocked) return ownerBlocked;

  const url = new URL(request.url);
  const now = new Date();
  const today = getRiyadhDateKey(now);
  const modeParam = url.searchParams.get("mode") ?? "day";
  if (!isSalesMode(modeParam)) {
    return NextResponse.json({ error: "mode must be day, week, month, quarter, or year" }, { status: 400 });
  }

  const dateParam = url.searchParams.get("date");
  const anchorDate = dateParam === null || dateParam === "" ? today : dateParam;
  if (!isSupportedSalesDateKey(anchorDate)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date" }, { status: 400 });
  }

  const report = await getSalesReport(tenantId, modeParam, anchorDate, now);
  return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
}
