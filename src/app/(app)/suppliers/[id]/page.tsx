import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/config";
import { withTenant } from "@/lib/db/tenant-context";
import {
  getSupplierCreditProfile,
  listSupplierCreditPayments,
  listSupplierReceipts,
} from "@/lib/suppliers/credit-profile";
import { SupplierCreditProfileClient } from "@/components/suppliers/supplier-credit-profile-client";

export default async function SupplierCreditProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  const tenantId = session!.user.tenantId;

  const [profile, receipts, payments, settings] = await Promise.all([
    getSupplierCreditProfile(tenantId, id),
    listSupplierReceipts(tenantId, id, 1),
    listSupplierCreditPayments(tenantId, id, 1),
    withTenant(tenantId, (tx) => tx.settings.findUniqueOrThrow({ where: { tenantId } })),
  ]);

  if (!profile || !receipts || !payments) {
    notFound();
  }

  const canManageCatalog = session!.user.role === "OWNER" || settings.cashierCanManageCatalog;

  return (
    <SupplierCreditProfileClient
      initialProfile={profile}
      initialReceipts={receipts}
      initialPayments={payments}
      canManageCatalog={canManageCatalog}
    />
  );
}
