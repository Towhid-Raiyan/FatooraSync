import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { assertOwnerRole } from "@/lib/rbac/require-owner";
import { getRiyadhDateKey } from "@/lib/statistics/sales-period";
import { CostingInputError, parseCostEntryCreate } from "@/lib/statistics/costing-input";
import { toCostingEntryDto } from "@/lib/statistics/get-costing-report";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const ownerBlocked = assertOwnerRole(session.user.role);
  if (ownerBlocked) return ownerBlocked;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    const parsed = parseCostEntryCreate(body, getRiyadhDateKey());
    const entry = await withTenant(tenantId, (tx) =>
      tx.costEntry.create({
        data: {
          entryDate: parsed.entryDate,
          amount: parsed.amount,
          category: parsed.category,
          note: parsed.note,
          paymentMethod: parsed.paymentMethod,
          createdByUserId: session.user.id || null,
        } as Prisma.CostEntryUncheckedCreateInput,
      })
    );
    return NextResponse.json(toCostingEntryDto(entry), { status: 201 });
  } catch (err) {
    if (err instanceof CostingInputError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
