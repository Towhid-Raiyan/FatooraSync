import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import { listSupplierReceiptsForTenant } from "@/lib/suppliers/receipts-list";
import { SupplierReceiptsClient } from "@/components/suppliers/supplier-receipts-client";

export default async function SupplierReceiptsPage() {
  const session = await auth();
  const tenantId = session!.user.tenantId;

  const [initial, settings] = await Promise.all([
    listSupplierReceiptsForTenant(tenantId, { page: 1 }),
    withTenant(tenantId, (tx) => tx.settings.findUniqueOrThrow({ where: { tenantId } })),
  ]);
  const canManageCatalog = session!.user.role === "OWNER" || settings.cashierCanManageCatalog;

  return <SupplierReceiptsClient initial={initial} canManageCatalog={canManageCatalog} />;
}
