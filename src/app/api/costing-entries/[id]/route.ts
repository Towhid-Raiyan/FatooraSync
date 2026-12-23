import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { assertOwnerRole } from "@/lib/rbac/require-owner";
import { getRiyadhDateKey } from "@/lib/statistics/sales-period";
import { CostingInputError, parseCostEntryPatch } from "@/lib/statistics/costing-input";
import { toCostingEntryDto } from "@/lib/statistics/get-costing-report";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const ownerBlocked = assertOwnerRole(session.user.role);
  if (ownerBlocked) return ownerBlocked;

  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    const existing = await withTenant(tenantId, (tx) => tx.costEntry.findUnique({ where: { id } }));
    if (!existing) {
      return NextResponse.json({ error: "Cost entry not found" }, { status: 404 });
    }

    const data = parseCostEntryPatch(body, getRiyadhDateKey());
    const entry = await withTenant(tenantId, (tx) =>
      tx.costEntry.update({ where: { id }, data })
    );
    return NextResponse.json(toCostingEntryDto(entry));
  } catch (err) {
    if (err instanceof CostingInputError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;
  const ownerBlocked = assertOwnerRole(session.user.role);
  if (ownerBlocked) return ownerBlocked;

  const { id } = await params;
  const existing = await withTenant(tenantId, (tx) => tx.costEntry.findUnique({ where: { id } }));
  if (!existing) {
    return NextResponse.json({ error: "Cost entry not found" }, { status: 404 });
  }

  await withTenant(tenantId, (tx) => tx.costEntry.delete({ where: { id } }));
  return NextResponse.json({ ok: true, id });
}
