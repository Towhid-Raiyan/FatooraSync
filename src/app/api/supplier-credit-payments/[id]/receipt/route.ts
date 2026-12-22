import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { assertTenantAccess } from "@/lib/billing/require-tenant-access";
import { getStoredSupplierCreditPaymentReceipt } from "@/lib/suppliers/credit-profile";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tenantId = session.user.tenantId;
  const blocked = await assertTenantAccess(tenantId);
  if (blocked) return blocked;

  const { id } = await params;
  const receipt = await getStoredSupplierCreditPaymentReceipt(tenantId, id);
  if (!receipt) {
    return NextResponse.json({ error: "Payment receipt not found" }, { status: 404 });
  }
  return NextResponse.json({ receipt });
}
